import { OUTPUT_SAMPLE_RATE } from '@framegantry/schema'
import { mustRun } from './ffmpeg.ts'
import { frameBoundary, mediaRate } from './media-clock.ts'
/**
 * 音频原语的 ffmpeg 落值（L6 侧）。
 *
 * 混杂逻辑与「混音增益求值」（compiler/src/primitives/audio.ts）是两份不同职责：
 *  - 原语给数学（秒/帧、包络、求和），浏览器与 Node 共用；
 *  - 这里把包络变成 ffmpeg 参数（volume / afade / adelay / amix），只有本包执行外部工具。
 * 非法输入显式失败，不产出「少一条轨」的输出：轨道数、时长、淡入淡出越界都在拼参数前判。
 */

export interface MixTrackInput {
  /** 已解析成绝对路径的音源 */
  src: string
  startSeconds?: number
  durationSeconds?: number
  /** 线性增益，1 = 原样 */
  gain?: number
  fadeInSeconds?: number
  fadeOutSeconds?: number
  /** 重采样后从原包络内读取的片段，在延迟到交付时钟前裁剪。 */
  sourceOffsetSamples?: number
  sourceDurationSeconds?: number
}

/** 按工程绝对样本窗截取。混音末尾由封装的独立时钟补齐或截去一个样本。 */
export function selectAudioWindow(tracks: readonly MixTrackInput[], fps: number, start: number, end: number) {
  const rate = mediaRate(fps)
  const boundary = (f: number) => frameBoundary(f, rate, OUTPUT_SAMPLE_RATE)
  const from = boundary(start),
    to = boundary(end),
    samples = boundary(end - start)
  if (from >= to || samples < 1) throw new MixError('E_MIX_DURATION', 'empty frame window')
  const selected = tracks.flatMap((t) => {
    if (t.sourceOffsetSamples !== undefined || t.sourceDurationSeconds !== undefined)
      throw new MixError('E_MIX_TRACK', 'an audio window cannot be cropped twice')
    const startSeconds = t.startSeconds ?? 0
    const duration = t.durationSeconds ?? end / fps
    const s = Math.round(startSeconds * OUTPUT_SAMPLE_RATE)
    const e = Math.round((startSeconds + duration) * OUTPUT_SAMPLE_RATE)
    if (!Number.isSafeInteger(s) || !Number.isSafeInteger(e) || startSeconds < 0 || duration <= 0)
      throw new MixError('E_MIX_TRACK', 'invalid source interval')
    const left = Math.max(from, s),
      right = Math.min(to, e)
    return left >= right
      ? []
      : [
          {
            ...t,
            startSeconds: (left - from) / OUTPUT_SAMPLE_RATE,
            durationSeconds: (right - left) / OUTPUT_SAMPLE_RATE,
            sourceOffsetSamples: left - s,
            sourceDurationSeconds: duration
          }
        ]
  })
  return { from, to, samples, endAdjustment: samples - (to - from), tracks: selected }
}

export class MixError extends Error {
  readonly code: string
  constructor(code: string, detail: string) {
    super(code + ': ' + detail)
    this.name = 'MixError'
    this.code = code
  }
}

export interface MixGraph {
  /** ffmpeg 的 -filter_complex 表达式 */
  filterComplex: string
  /** 输入参数：每个轨一条 -i */
  inputs: string[]
  /** 输出标签 */
  label: string
}

function num(v: unknown, name: string, i: number): number {
  if (typeof v !== 'number' || !Number.isFinite(v)) {
    throw new MixError('E_MIX_TRACK', 'tracks[' + i + '].' + name + ' must be a finite number, got ' + String(v))
  }
  return v
}

/**
 * 拼混音图。顺序固定为声明顺序（同一份输入两次拼出同一字符串），
 * amix 的 inputs 数量来自实际轨数，不做「静默补齐到 2」这类猜测。
 */
export function mixFilterGraph(tracks: readonly MixTrackInput[], durationSeconds: number): MixGraph {
  if (!Array.isArray(tracks) || tracks.length === 0) {
    throw new MixError('E_MIX_EMPTY', 'mixing needs at least one track')
  }
  if (!Number.isFinite(durationSeconds) || durationSeconds <= 0) {
    throw new MixError('E_MIX_DURATION', 'durationSeconds must be positive, got ' + String(durationSeconds))
  }
  const chains: string[] = []
  const labels: string[] = []
  for (const [i, t] of tracks.entries()) {
    if (typeof t.src !== 'string' || t.src.trim().length === 0) {
      throw new MixError('E_MIX_TRACK', 'tracks[' + i + '].src must be a non-empty path')
    }
    const start = t.startSeconds === undefined ? 0 : num(t.startSeconds, 'startSeconds', i)
    if (start < 0) throw new MixError('E_MIX_TRACK', 'tracks[' + i + '].startSeconds must be >= 0')
    const duration = t.durationSeconds === undefined ? durationSeconds : num(t.durationSeconds, 'durationSeconds', i)
    if (duration <= 0) throw new MixError('E_MIX_TRACK', 'tracks[' + i + '].durationSeconds must be > 0')
    const gain = t.gain === undefined ? 1 : num(t.gain, 'gain', i)
    if (gain < 0) throw new MixError('E_MIX_GAIN', 'tracks[' + i + '].gain must be >= 0, got ' + String(gain))
    const fadeIn = t.fadeInSeconds === undefined ? 0 : num(t.fadeInSeconds, 'fadeInSeconds', i)
    const fadeOut = t.fadeOutSeconds === undefined ? 0 : num(t.fadeOutSeconds, 'fadeOutSeconds', i)
    if (fadeIn < 0 || fadeOut < 0) throw new MixError('E_MIX_FADE', 'tracks[' + i + '] fade seconds must be >= 0')
    const sourceDuration =
      t.sourceDurationSeconds === undefined ? duration : num(t.sourceDurationSeconds, 'sourceDurationSeconds', i)
    const offset = t.sourceOffsetSamples ?? 0
    if (!Number.isSafeInteger(offset) || offset < 0 || sourceDuration <= 0)
      throw new MixError('E_MIX_TRACK', 'invalid source trim')
    if (fadeIn + fadeOut > sourceDuration) {
      throw new MixError(
        'E_MIX_FADE_OVERLAP',
        'tracks[' + i + '] fadeIn ' + fadeIn + 's + fadeOut ' + fadeOut + 's exceed duration ' + sourceDuration + 's'
      )
    }
    const delaySamples = Math.round(start * OUTPUT_SAMPLE_RATE)
    const endSamples = Math.round((start + duration) * OUTPUT_SAMPLE_RATE)
    const sourceEnd = offset + (endSamples - delaySamples)
    if (!Number.isSafeInteger(sourceEnd) || sourceEnd > Math.ceil(sourceDuration * OUTPUT_SAMPLE_RATE))
      throw new MixError('E_MIX_TRACK', 'source trim exceeds interval')
    if (!Number.isSafeInteger(delaySamples) || !Number.isSafeInteger(endSamples) || endSamples <= delaySamples)
      throw new MixError(
        'E_MIX_TRACK',
        'tracks[' + i + '] bounds must form a nonempty interval on the output sample clock'
      )
    // Resolve both absolute endpoints on the same clock; rounding the duration
    // separately can create a one-sample hole or overlap at a shared boundary.
    const parts = [
      'asetpts=PTS-STARTPTS',
      'aresample=' + OUTPUT_SAMPLE_RATE,
      'atrim=end_sample=' + sourceEnd,
      'volume=' + gain
    ]
    if (fadeIn > 0) parts.push('afade=t=in:st=0:d=' + fadeIn)
    if (fadeOut > 0) parts.push('afade=t=out:st=' + (sourceDuration - fadeOut) + ':d=' + fadeOut)
    if (offset > 0) parts.push('atrim=start_sample=' + offset, 'asetpts=PTS-STARTPTS')
    // FFmpeg's S suffix denotes samples, not milliseconds.
    if (delaySamples > 0) parts.push('adelay=delays=' + delaySamples + 'S:all=1')
    const label = 'm' + i
    chains.push('[' + i + ':a]' + parts.join(',') + '[' + label + ']')
    labels.push('[' + label + ']')
  }
  const mix =
    tracks.length === 1
      ? labels[0] + 'anull'
      : labels.join('') + 'amix=inputs=' + tracks.length + ':duration=longest:dropout_transition=0:normalize=0'
  const samples = Math.round(durationSeconds * OUTPUT_SAMPLE_RATE)
  if (!Number.isSafeInteger(samples) || samples < 1) throw new MixError('E_MIX_DURATION', 'invalid output sample count')
  return {
    filterComplex:
      chains.join(';') + ';' + mix + ',apad=whole_len=' + samples + ',atrim=end_sample=' + samples + '[aout]',
    inputs: tracks.map((t) => t.src),
    label: 'aout'
  }
}

/** Use the same sample-clock graph for all final mix consumers. */
export async function mixAudioFile(
  tracks: readonly MixTrackInput[],
  durationSeconds: number,
  out: string,
  options: { preserveHeadroom?: boolean } = {}
): Promise<string> {
  const graph = mixFilterGraph(tracks, durationSeconds)
  const args = ['-hide_banner', '-nostats', '-y']
  if (options.preserveHeadroom) args.push('-xerror')
  for (const src of graph.inputs) args.push('-i', src)
  args.push('-filter_complex', graph.filterComplex, '-map', '[' + graph.label + ']', '-ac', '2')
  if (options.preserveHeadroom) args.push('-c:a', 'pcm_f32le')
  args.push(out)
  await mustRun('ffmpeg', args, { timeoutMs: 300000 })
  return out
}
