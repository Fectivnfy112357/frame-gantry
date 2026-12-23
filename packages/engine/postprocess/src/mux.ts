import { OUTPUT_SAMPLE_RATE } from '@framegantry/schema'
import { existsSync, writeFileSync, mkdirSync, readdirSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import type { EncodeSpec } from '@framegantry/schema'
import { escapeFilterPath, mustRun, ToolError } from './ffmpeg.ts'
import {
  frameBoundary,
  frameRateArg,
  mediaRate,
  movieTimescale,
  nearestPositive,
  positiveFraction,
  type Rational
} from './media-clock.ts'

const MEDIA_TIMEOUT_MS = 300000

export interface MuxInput {
  framesDir: string
  fps: number
  audio: string | null
  encodeSpec: EncodeSpec
  outFile: string
  /** 段编码：每段首帧强制 IDR，否则 concat 后接缝处会多出可辨的预测残差 */
  forceKeyframeAtStart?: boolean
  /**
   * 全片作用域的 .cube（LUT 资产的唯一参数来源）。
   * 给了就在编码滤镜链里加 lut3d：这一层包含 UI/字幕/视频（显示参考层），
   * 所以调用方必须已经显式承认过这一点（声明侧的 includesDisplayReference）。
   */
  lutCube?: string | null
}

/**
 * 视频编码参数的**唯一构造点**（B1 的硬要求）。
 *
 * `muxArgs`（整片/单段帧序列）与 `concatArgs`（段拼接）都从这里取编码参数；
 * 任何其它文件再拼一份 `-c:v libx264 …`，就等于「同一批帧有两种成片」，
 * C1 口径当场失效。SIL-ENC-04 用扫描守住这一条。
 */
export function encoderArgs(encodeSpec: EncodeSpec, fps: number): string[] {
  return [
    '-c:v',
    'libx264',
    '-pix_fmt',
    encodeSpec.pix_fmt,
    '-r',
    frameRateArg(fps),
    '-colorspace',
    encodeSpec.colorMatrix,
    '-color_primaries',
    encodeSpec.colorPrimaries,
    '-color_trc',
    encodeSpec.colorTransfer,
    // v1 显式写 limited range：yuv420p 下 ffmpeg 默认也是 tv，但「默认」不是「声明」，
    // 读回码流时才不会靠猜。full range 不在 v1 的承诺里。
    '-color_range',
    'tv',
    // ffmpeg 8 的 -color_* 是容器级提示，h264 还需写进码流（否则 ffprobe 读不到 primaries/transfer）
    '-x264-params',
    'colorprim=' +
      encodeSpec.colorPrimaries +
      ':transfer=' +
      encodeSpec.colorTransfer +
      ':colormatrix=' +
      encodeSpec.colorMatrix
  ]
}

/** 音轨参数的唯一构造点（与 encoderArgs 成对，concat 复用同一对）。 */
export function audioArgs(encodeSpec: EncodeSpec, hasAudio: boolean, endSample?: number): string[] {
  if (!hasAudio || encodeSpec.streamLayout !== 'video+audio') return ['-an']
  const aac = ['-c:a', 'aac', '-ar', String(OUTPUT_SAMPLE_RATE)]
  if (endSample === undefined) return [...aac, '-af', 'apad', '-shortest']
  return [...aac, '-af', 'aresample=' + OUTPUT_SAMPLE_RATE + ',apad,atrim=end_sample=' + endSample]
}

/** 帧序列 → mp4 的完整参数。 */
export function muxArgs(i: MuxInput, audioEndSample?: number): string[] {
  const pattern = join(i.framesDir, 'frame_%06d.png')
  const args = [
    '-hide_banner',
    '-nostats',
    '-y',
    // Do not allow image2 to conceal a corrupt PNG as a successfully decoded frame.
    '-xerror',
    '-err_detect',
    'explode',
    '-framerate',
    frameRateArg(i.fps),
    '-start_number',
    '1',
    '-i',
    pattern
  ]
  const hasAudio = Boolean(i.audio && i.encodeSpec.streamLayout === 'video+audio')
  if (hasAudio) args.push('-i', i.audio!, '-map', '0:v:0', '-map', '1:a:0')
  if (i.lutCube) args.push('-vf', 'lut3d=' + escapeFilterPath(i.lutCube))
  args.push(...encoderArgs(i.encodeSpec, i.fps))
  args.push(...audioArgs(i.encodeSpec, hasAudio, audioEndSample))
  // MP4 edit durations use the movie clock; a millisecond clock can round
  // away part of an otherwise exact AAC endpoint. Keep the video track clock.
  if (audioEndSample !== undefined && hasAudio) args.push('-movie_timescale', movieTimescale(i.fps, OUTPUT_SAMPLE_RATE))
  if (i.forceKeyframeAtStart) args.push('-force_key_frames', '0')
  args.push(i.outFile)
  return args
}

export function audioEndSample(frames: number, fps: number): number {
  const end = frameBoundary(frames, mediaRate(fps), OUTPUT_SAMPLE_RATE)
  if (!Number.isSafeInteger(end) || end <= 0)
    throw new Error('E_MIX_DURATION: video extent cannot be represented on the output sample clock')
  return end
}

/** image2 reads the contiguous, one-based sequence. */
export function countSequenceFrames(directory: string): number {
  const names = readdirSync(directory).filter((name) => /^frame_\d+\.png$/.test(name))
  const canonical = new Set(names)
  for (let frame = 1; frame <= names.length; frame++) {
    if (!canonical.has('frame_' + String(frame).padStart(6, '0') + '.png'))
      throw new Error('E_FRAME_SEQUENCE: missing, duplicate or out-of-range numbered frame in ' + directory)
  }
  return names.length
}

async function runMux(args: string[]) {
  try {
    await mustRun('ffmpeg', args, { timeoutMs: MEDIA_TIMEOUT_MS })
  } catch (error) {
    if (error instanceof ToolError && /matches no streams/.test(error.stderr) && /'1:a:0'/.test(error.stderr))
      throw new Error('E_MUX_AUDIO: supplied file does not contain the requested audio stream', { cause: error })
    throw error
  }
}

/** 封装：帧序列 + 可选音轨 → mp4。编码参数严格来自 encodeSpec（不改写）。 */
export async function mux(i: MuxInput): Promise<string> {
  if (!existsSync(join(i.framesDir, 'frame_000001.png'))) throw new Error('E_NO_FRAMES: ' + i.framesDir)
  const endSample =
    i.audio && i.encodeSpec.streamLayout === 'video+audio'
      ? audioEndSample(countSequenceFrames(i.framesDir), i.fps)
      : undefined
  await runMux(muxArgs(i, endSample))
  return i.outFile
}

/** Attach a whole synchronized audio mix without recomputing a verified video stream. */
export async function muxVideoTrack(
  video: string,
  audio: string | null,
  fps: number,
  frames: number,
  encodeSpec: EncodeSpec,
  outFile: string
): Promise<void> {
  const hasAudio = Boolean(audio && encodeSpec.streamLayout === 'video+audio')
  const args = ['-hide_banner', '-nostats', '-y', '-i', video]
  if (hasAudio) args.push('-i', audio!)
  args.push('-map', '0:v:0')
  if (hasAudio) args.push('-map', '1:a:0')
  args.push('-c:v', 'copy')
  args.push(...audioArgs(encodeSpec, hasAudio, hasAudio ? audioEndSample(frames, fps) : undefined))
  if (hasAudio) args.push('-movie_timescale', movieTimescale(fps, OUTPUT_SAMPLE_RATE))
  args.push(outFile)
  await runMux(args)
}

export interface ConcatInput {
  /** 已编码段文件，按播放顺序 */
  segments: readonly string[]
  fps: number
  audio: string | null
  encodeSpec: EncodeSpec
  outFile: string
  /** concat 清单落盘路径（缺省 outFile + '.concat.txt'） */
  listFile?: string
  /** 整条片的音轨（段内已 -an 时用这个；为 null 则不混入音频） */
  audioForFilm?: string | null
}

/**
 * 段拼接参数：**不二次编码视频**（每段已按 encoderArgs 编好，首帧是 IDR），
 * 只做容器级重封装 + 颜色标记 + 音轨。颜色/音频参数与 muxArgs 同源。
 */
export function concatArgs(i: ConcatInput, endSample?: number): string[] {
  const listFile = i.listFile ?? i.outFile + '.concat.txt'
  const audio = i.audioForFilm ?? i.audio
  const hasAudio = Boolean(audio && i.encodeSpec.streamLayout === 'video+audio')
  const args = ['-hide_banner', '-nostats', '-y', '-f', 'concat', '-safe', '0', '-i', listFile]
  if (hasAudio) args.push('-i', audio!, '-map', '0:v:0', '-map', '1:a:0', '-c:v', 'copy')
  else args.push('-map', '0:v:0', '-c', 'copy')
  args.push(
    '-colorspace',
    i.encodeSpec.colorMatrix,
    '-color_primaries',
    i.encodeSpec.colorPrimaries,
    '-color_trc',
    i.encodeSpec.colorTransfer
  )
  args.push(...audioArgs(i.encodeSpec, hasAudio, endSample))
  if (hasAudio && endSample !== undefined) args.push('-movie_timescale', movieTimescale(i.fps, OUTPUT_SAMPLE_RATE))
  args.push(i.outFile)
  return args
}

async function inspectSegment(file: string, i: ConcatInput) {
  const fail = (reason: string): never => {
    throw new Error('E_CONCAT_SEGMENT: ' + reason + ': ' + file)
  }
  let metadata: { streams?: Array<Record<string, unknown>>; packets?: Array<{ flags?: string }> }
  try {
    const probe = await mustRun(
      'ffprobe',
      [
        '-v',
        'error',
        '-read_intervals',
        '%+#1',
        '-show_streams',
        '-show_packets',
        '-show_entries',
        'stream=codec_type,codec_name,r_frame_rate,avg_frame_rate,time_base,start_pts,duration_ts,nb_frames,width,height,sample_aspect_ratio,pix_fmt,color_range,color_primaries,color_transfer,color_space:packet=flags',
        '-of',
        'json',
        resolve(file)
      ],
      { timeoutMs: MEDIA_TIMEOUT_MS }
    )
    metadata = JSON.parse(probe.stdout)
  } catch (error) {
    throw new Error('E_CONCAT_SEGMENT: unreadable stream metadata: ' + file, { cause: error })
  }
  const stream = metadata.streams?.[0]
  if (metadata.streams?.length !== 1 || !stream || stream.codec_type !== 'video')
    return fail('expected exactly one video stream without a segment audio track')
  if (
    stream.codec_name !== i.encodeSpec.codec ||
    stream.pix_fmt !== i.encodeSpec.pix_fmt ||
    stream.color_range !== 'tv' ||
    stream.color_primaries !== i.encodeSpec.colorPrimaries ||
    stream.color_transfer !== i.encodeSpec.colorTransfer ||
    stream.color_space !== i.encodeSpec.colorMatrix
  )
    return fail('codec, pixel format or color metadata disagrees with the encoding specification')
  const rate = positiveFraction(stream.r_frame_rate)
  const average = positiveFraction(stream.avg_frame_rate)
  if (
    !rate ||
    !average ||
    rate.numerator * mediaRate(i.fps).denominator !== mediaRate(i.fps).numerator * rate.denominator ||
    rate.numerator * average.denominator !== average.numerator * rate.denominator
  )
    return fail('frame rate disagrees with the requested constant video clock')
  const timeBase = positiveFraction(stream.time_base)
  const frames = Number(stream.nb_frames)
  const ticks = Number(stream.duration_ts)
  if (
    !timeBase ||
    stream.start_pts !== 0 ||
    !Number.isSafeInteger(frames) ||
    frames <= 0 ||
    !Number.isSafeInteger(ticks) ||
    ticks <= 0 ||
    BigInt(ticks) * timeBase.numerator * rate.numerator !== BigInt(frames) * timeBase.denominator * rate.denominator
  )
    return fail('declared frame count and duration do not fit a zero-origin time base')
  if (
    (rate.denominator * timeBase.denominator) % (rate.numerator * timeBase.numerator) !== 0n ||
    !metadata.packets?.[0]?.flags?.includes('K')
  )
    return fail('time base needs integral frame ticks and a keyframe first packet')
  return {
    frames,
    timeBase,
    frameTicks: (rate.denominator * timeBase.denominator) / (rate.numerator * timeBase.numerator),
    geometry: [stream.width, stream.height, stream.sample_aspect_ratio]
  }
}

// External H.264 clips may store packets in decode order rather than display order.
// Keep a bounded reorder buffer (16 pending pictures, the supported AVC DPB ceiling),
// not all timestamps in the clip. Metadata headers alone cannot certify a CFR grid.
const MAX_PENDING_PICTURES = 16
// Three signed 64-bit decimal fields plus the two separators.
const MAX_PACKET_ROW = 3 * 20 + 2
async function inspectSegmentClock(file: string, frames: number, ticks: bigint): Promise<bigint> {
  const fail = (reason: string): never => {
    throw new Error('E_CONCAT_SEGMENT: ' + reason + ': ' + file)
  }
  let partial = ''
  let count = 0
  let nextFrame = 0n
  let firstDts: bigint | undefined
  const pending = new Set<bigint>()
  const packet = (line: string) => {
    const row = /^(-?\d{1,19}),(-?\d{1,19}),(\d{1,19})$/.exec(line.replace(/\r$/, ''))
    if (!row) return fail('presentation packet has missing or unreadable clock metadata')
    const pts = BigInt(row[1]!)
    const dts = BigInt(row[2]!)
    const duration = BigInt(row[3]!)
    firstDts ??= dts
    if (count >= frames || pts < 0 || pts % ticks !== 0n)
      return fail('presentation packet is outside the declared frame grid')
    const frame = pts / ticks
    if (frame >= BigInt(frames) || frame < nextFrame || pending.has(frame))
      return fail('presentation grid has a missing, duplicate or out-of-range frame')
    if (dts !== firstDts + BigInt(count) * ticks || duration !== ticks)
      return fail('packet decode clock or duration disagrees with the declared frame grid')
    count++
    if (frame === nextFrame) {
      nextFrame++
      while (pending.delete(nextFrame)) nextFrame++
    } else {
      pending.add(frame)
      if (pending.size > MAX_PENDING_PICTURES) return fail('presentation reordering exceeds the AVC picture budget')
    }
  }
  try {
    await mustRun(
      'ffprobe',
      [
        '-v',
        'error',
        '-select_streams',
        'v:0',
        '-show_packets',
        '-show_entries',
        'packet=pts,dts,duration',
        '-of',
        'csv=p=0',
        resolve(file)
      ],
      {
        timeoutMs: MEDIA_TIMEOUT_MS,
        onBytes(chunk) {
          const text = chunk.toString('ascii')
          let start = 0
          for (let end = text.indexOf('\n'); end >= 0; end = text.indexOf('\n', start)) {
            packet(partial + text.slice(start, end))
            partial = ''
            start = end + 1
          }
          partial += text.slice(start)
          if (partial.length > MAX_PACKET_ROW) fail('presentation packet clock row is too long')
        }
      }
    )
    if (partial) packet(partial)
  } catch (error) {
    if (error instanceof Error && error.message.startsWith('E_CONCAT_SEGMENT:')) throw error
    throw new Error('E_CONCAT_SEGMENT: could not verify the packet clock: ' + file, { cause: error })
  }
  if (firstDts === undefined || count !== frames || nextFrame !== BigInt(frames))
    return fail('presentation packet count does not cover the declared frame grid')
  return firstDts
}

/** Lower-level callers supply pre-encoded, compatible single-track clips, never their claimed counts. */
export async function concatSegments(i: ConcatInput): Promise<string> {
  if (i.segments.length === 0) throw new Error('E_CONCAT_NO_SEGMENTS: nothing to concat')
  const counts: number[] = []
  let reference: Awaited<ReturnType<typeof inspectSegment>> | undefined
  let decodeStart: bigint | undefined
  for (const file of i.segments) {
    const clip = await inspectSegment(file, i)
    if (reference) {
      const { numerator, denominator } = clip.timeBase
      if (numerator * reference.timeBase.denominator !== denominator * reference.timeBase.numerator)
        throw new Error('E_CONCAT_SEGMENT: video time base differs from the first segment: ' + file)
      if (clip.frameTicks !== reference.frameTicks)
        throw new Error('E_CONCAT_SEGMENT: video frame tick interval differs from the first segment: ' + file)
      if (clip.geometry.some((value, index) => value !== reference?.geometry[index]))
        throw new Error('E_CONCAT_SEGMENT: dimensions or sample aspect ratio differ from the first segment: ' + file)
    }
    const firstDts = await inspectSegmentClock(file, clip.frames, clip.frameTicks)
    if (decodeStart !== undefined && firstDts !== decodeStart)
      throw new Error('E_CONCAT_SEGMENT: video decode clock origin differs from the first segment: ' + file)
    decodeStart ??= firstDts
    reference ??= clip
    counts.push(clip.frames)
  }
  return concatEncodedSegments(i, counts, reference)
}

type ExternalVideoClock = { readonly frameTicks: bigint; readonly timeBase: Rational }
const MICROS_PER_SECOND = 1_000_000
const MAX_MEDIA_TICKS = (1n << 63n) - 1n

function externalBoundaryMicros(frames: number, { frameTicks, timeBase }: ExternalVideoClock): number {
  const { numerator, denominator } = timeBase
  const ticks = BigInt(frames) * frameTicks
  const micros = nearestPositive(ticks * numerator * BigInt(MICROS_PER_SECOND), denominator)
  const restored = nearestPositive(micros * denominator, numerator * BigInt(MICROS_PER_SECOND))
  if (ticks > MAX_MEDIA_TICKS || micros > BigInt(Number.MAX_SAFE_INTEGER) || restored !== ticks)
    throw new Error(
      'E_CONCAT_CLOCK: boundary at frame ' +
        frames +
        ' cannot preserve track PTS ' +
        ticks +
        ' through concat microseconds (would become ' +
        restored +
        ')'
    )
  return Number(micros)
}

/** The encodeFrames caller just encoded each sequence with the same video args. */
export async function concatEncodedSegments(
  i: ConcatInput,
  counts: readonly number[],
  externalClock?: ExternalVideoClock
): Promise<string> {
  if (i.segments.length === 0) throw new Error('E_CONCAT_NO_SEGMENTS: nothing to concat')
  const hasAudio = Boolean((i.audioForFilm ?? i.audio) && i.encodeSpec.streamLayout === 'video+audio')
  if (counts.length !== i.segments.length || counts.some((count) => !Number.isSafeInteger(count) || count <= 0))
    throw new Error('E_CONCAT_CLOCK: expected a positive frame count for every segment')

  const listFile = i.listFile ?? i.outFile + '.concat.txt'
  let frames = 0
  let boundary = 0
  const lines = i.segments.map((file, index) => {
    const absolute = resolve(file)
    if (/[\r\n]/.test(absolute)) throw new Error('E_CONCAT_PATH: invalid line break in segment file')
    const line = "file '" + absolute.replace(/'/g, "'\\''") + "'"
    frames += counts[index]!
    // The concat demuxer works in microseconds. Quantize absolute boundaries
    // and then subtract, so rounding cannot accumulate at each segment.
    if (!Number.isSafeInteger(frames)) throw new Error('E_CONCAT_CLOCK: unsafe cumulative frame count')
    const next = externalClock
      ? externalBoundaryMicros(frames, externalClock)
      : frameBoundary(frames, mediaRate(i.fps), MICROS_PER_SECOND)
    if (!Number.isSafeInteger(next) || next <= boundary)
      throw new Error('E_CONCAT_CLOCK: segment extent cannot be represented on the concat clock')
    const duration = next - boundary
    boundary = next
    return (
      line +
      '\nduration ' +
      Math.floor(duration / MICROS_PER_SECOND) +
      '.' +
      String(duration % MICROS_PER_SECOND).padStart(6, '0')
    )
  })
  mkdirSync(dirname(listFile), { recursive: true })
  writeFileSync(listFile, lines.join('\n') + '\n')
  await runMux(concatArgs({ ...i, listFile }, hasAudio ? audioEndSample(frames, i.fps) : undefined))
  return i.outFile
}

/**
 * A decoded frame count alone cannot reveal a shifted or duplicated
 * presentation instant. Check the final container's actual stream clocks
 * and packet grid before the caller replaces the deliverable.
 */
export async function verifyFinalClock(file: string, fps: number, frames: number, hasAudio: boolean): Promise<void> {
  const stableInteger = (n: unknown): n is number => typeof n === 'number' && Number.isSafeInteger(n)
  const result = await mustRun(
    'ffprobe',
    [
      '-v',
      'error',
      '-show_streams',
      '-show_entries',
      'stream=codec_type,time_base,start_pts,duration_ts,sample_rate',
      '-of',
      'json',
      file
    ],
    { timeoutMs: MEDIA_TIMEOUT_MS }
  )
  const { streams } = JSON.parse(result.stdout) as { streams?: Array<Record<string, unknown>> }
  const video = streams?.find((s) => s.codec_type === 'video')
  const audio = streams?.find((s) => s.codec_type === 'audio')
  if (!video || video.start_pts !== 0 || streams?.length !== (hasAudio ? 2 : 1))
    throw new Error('E_MEDIA_PRESENTATION: missing expected stream or nonzero video origin: ' + file)
  const time = positiveFraction(video.time_base)
  const rate = mediaRate(fps)
  if (!time || !stableInteger(video.duration_ts))
    throw new Error('E_MEDIA_PRESENTATION: unknown video track extent: ' + file)
  const tickNumerator = rate.denominator * time.denominator
  const tickDenominator = rate.numerator * time.numerator
  const ticks = tickNumerator / tickDenominator
  if (!ticks || tickNumerator % tickDenominator || BigInt(video.duration_ts) !== BigInt(frames) * ticks)
    throw new Error('E_MEDIA_PRESENTATION: video duration disagrees with frame clock: ' + file)
  try {
    await inspectSegmentClock(file, frames, ticks)
  } catch (cause) {
    throw new Error('E_MEDIA_PRESENTATION: video packets do not cover the frame clock: ' + file, { cause })
  }
  if (hasAudio) {
    const time = positiveFraction(audio?.time_base)
    if (
      !audio ||
      audio.start_pts !== 0 ||
      Number(audio.sample_rate) !== OUTPUT_SAMPLE_RATE ||
      !time ||
      !stableInteger(audio.duration_ts) ||
      BigInt(audio.duration_ts) * time.numerator * BigInt(OUTPUT_SAMPLE_RATE) !==
        BigInt(audioEndSample(frames, fps)) * time.denominator
    )
      throw new Error('E_MEDIA_PRESENTATION: audio origin or endpoint disagrees with the shared sample clock: ' + file)
  }
}
