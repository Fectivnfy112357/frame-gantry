import { OUTPUT_SAMPLE_RATE } from '@framegantry/schema'
import { existsSync, writeFileSync, mkdirSync, readdirSync } from 'node:fs'
import { dirname, join } from 'node:path'
import type { EncodeSpec } from '@framegantry/schema'
import { mustRun } from './ffmpeg.ts'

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
    String(fps),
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
  const args = ['-hide_banner', '-nostats', '-y', '-framerate', String(i.fps), '-start_number', '1', '-i', pattern]
  if (i.audio) args.push('-i', i.audio)
  if (i.lutCube) args.push('-vf', 'lut3d=' + i.lutCube)
  args.push(...encoderArgs(i.encodeSpec, i.fps))
  args.push(...audioArgs(i.encodeSpec, i.audio !== null, audioEndSample))
  // MP4 edit durations use the movie clock; a millisecond clock can round
  // away part of an otherwise exact AAC endpoint. Keep the video track clock.
  if (audioEndSample !== undefined && i.audio && i.encodeSpec.streamLayout === 'video+audio')
    args.push('-movie_timescale', String(OUTPUT_SAMPLE_RATE))
  if (i.forceKeyframeAtStart) args.push('-force_key_frames', '0')
  args.push(i.outFile)
  return args
}

/** 封装：帧序列 + 可选音轨 → mp4。编码参数严格来自 encodeSpec（不改写）。 */
export async function mux(i: MuxInput): Promise<string> {
  if (!existsSync(join(i.framesDir, 'frame_000001.png'))) throw new Error('E_NO_FRAMES: ' + i.framesDir)
  let endSample: number | undefined
  if (i.audio && i.encodeSpec.streamLayout === 'video+audio') {
    // image2 reads the contiguous, one-based sequence. Bound audio to that
    // clock before encoding rather than letting -shortest depend on mux queues.
    const names = new Set(readdirSync(i.framesDir))
    let frames = 1
    while (names.has('frame_' + String(frames + 1).padStart(6, '0') + '.png')) frames++
    endSample = Math.round((frames * OUTPUT_SAMPLE_RATE) / i.fps)
    if (!Number.isSafeInteger(endSample) || endSample <= 0)
      throw new Error('E_MIX_DURATION: video extent cannot be represented on the output sample clock')
  }
  await mustRun('ffmpeg', muxArgs(i, endSample), { timeoutMs: 300000 })
  return i.outFile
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
export function concatArgs(i: ConcatInput): string[] {
  const listFile = i.listFile ?? i.outFile + '.concat.txt'
  const audio = i.audioForFilm ?? i.audio
  const args = ['-hide_banner', '-nostats', '-y', '-f', 'concat', '-safe', '0', '-i', listFile, '-c', 'copy']
  args.push(
    '-colorspace',
    i.encodeSpec.colorMatrix,
    '-color_primaries',
    i.encodeSpec.colorPrimaries,
    '-color_trc',
    i.encodeSpec.colorTransfer
  )
  args.push(...audioArgs(i.encodeSpec, audio !== null))
  args.push(i.outFile)
  return args
}

export async function concatSegments(i: ConcatInput): Promise<string> {
  if (i.segments.length === 0) throw new Error('E_CONCAT_NO_SEGMENTS: nothing to concat')
  const listFile = i.listFile ?? i.outFile + '.concat.txt'
  mkdirSync(dirname(listFile), { recursive: true })
  writeFileSync(listFile, i.segments.map((s) => "file '" + s.replace(/'/g, "'\\''") + "'").join('\n') + '\n')
  await mustRun('ffmpeg', concatArgs({ ...i, listFile, audio: i.audioForFilm ?? i.audio }), { timeoutMs: 300000 })
  return i.outFile
}
