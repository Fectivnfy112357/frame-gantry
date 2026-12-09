/**
 * 音频（原语域，编排侧）：cue、节拍对齐、混音与音量淡入淡出。
 *
 * 音频不是树节点（架构附录 A 明列，development §3.5 复述）：它不产生帧，所以这里只给
 * 「秒/帧/样本」之间的确定性换算与增益求值，由 L6 后处理把它们变成 ffmpeg 参数。
 * 组件与 agent 用同一份函数对齐节拍与 cue，避免「画面按帧、声音按秒」两套时间基准。
 */

export class AudioPrimitiveError extends Error {
  readonly code: string
  constructor(code: string, detail: string) {
    super(code + ': ' + detail)
    this.name = 'AudioPrimitiveError'
    this.code = code
  }
}

export interface BeatGridSpec {
  bpm: number
  fps: number
  /** 第 0 拍落在第几帧（默认 0）；对齐首帧的重拍 */
  offsetFrames?: number
  /** 全片帧数；给了就能把拍子表裁到片长内 */
  durationFrames?: number
}

export interface BeatGrid {
  bpm: number
  fps: number
  /** 每拍的秒数（60 / bpm） */
  beatSeconds: number
  /** 每拍的帧数（可为小数：24fps 下 120bpm = 12 帧/拍，90bpm = 16 帧/拍，140bpm = 10.2857…） */
  beatFrames: number
  /** 落在片长内的拍子（帧号四舍五入到整数帧，去重后升序） */
  frames: number[]
}

/** 节拍网格：同一 (bpm, fps, offset) 恒等；非法参数抛错，不静默取 0。 */
export function beatGrid(spec: BeatGridSpec): BeatGrid {
  const { bpm, fps } = spec
  if (!Number.isFinite(bpm) || bpm <= 0)
    throw new AudioPrimitiveError('E_AUDIO_BPM', 'bpm must be positive, got ' + String(bpm))
  if (!Number.isFinite(fps) || fps <= 0)
    throw new AudioPrimitiveError('E_AUDIO_FPS', 'fps must be positive, got ' + String(fps))
  const offset = spec.offsetFrames ?? 0
  if (!Number.isInteger(offset) || offset < 0) {
    throw new AudioPrimitiveError(
      'E_AUDIO_OFFSET',
      'offsetFrames must be a non-negative integer, got ' + String(offset)
    )
  }
  const duration = spec.durationFrames
  if (duration !== undefined && (!Number.isInteger(duration) || duration <= 0)) {
    throw new AudioPrimitiveError(
      'E_AUDIO_DURATION',
      'durationFrames must be a positive integer, got ' + String(duration)
    )
  }
  const beatSeconds = 60 / bpm
  const beatFrames = beatSeconds * fps
  const frames: number[] = []
  const limit = duration ?? Number.POSITIVE_INFINITY
  for (let i = 0; ; i++) {
    const f = Math.round(offset + i * beatFrames)
    if (f >= limit) break
    if (frames[frames.length - 1] !== f) frames.push(f)
    if (i > 100000) throw new AudioPrimitiveError('E_AUDIO_GRID', 'beat grid exceeded 100000 beats; check bpm/fps')
  }
  return { bpm, fps, beatSeconds, beatFrames, frames }
}

/** cue → 帧：四舍五入到最近整数帧（与 G2 的整数帧口径一致）。 */
export function cueFrame(seconds: number, fps: number): number {
  if (!Number.isFinite(seconds) || seconds < 0) {
    throw new AudioPrimitiveError('E_AUDIO_SECONDS', 'seconds must be a non-negative number, got ' + String(seconds))
  }
  if (!Number.isFinite(fps) || fps <= 0)
    throw new AudioPrimitiveError('E_AUDIO_FPS', 'fps must be positive, got ' + String(fps))
  return Math.round(seconds * fps)
}

export interface EnvelopeSpec {
  durationSeconds: number
  /** 线性增益，1 = 原样 */
  gain?: number
  fadeInSeconds?: number
  fadeOutSeconds?: number
  /** 取样时刻（秒） */
  at: number
}

/**
 * 音量包络：分段线性的淡入/淡出 × 恒定增益。
 * 取样越界返回 0（时间轴上没声音就是 0），但把「淡入+淡出超过时长」当错误——
 * 那不是越界取值，是编排本身不成立。
 */
export function envelopeAt(spec: EnvelopeSpec): number {
  const { durationSeconds, at } = spec
  const gain = spec.gain ?? 1
  const fadeIn = spec.fadeInSeconds ?? 0
  const fadeOut = spec.fadeOutSeconds ?? 0
  for (const [k, v] of Object.entries({ durationSeconds, gain, fadeIn, fadeOut, at })) {
    if (!Number.isFinite(v)) throw new AudioPrimitiveError('E_AUDIO_ENVELOPE', k + ' must be finite, got ' + String(v))
  }
  if (durationSeconds <= 0) throw new AudioPrimitiveError('E_AUDIO_DURATION', 'durationSeconds must be > 0')
  if (gain < 0) throw new AudioPrimitiveError('E_AUDIO_GAIN', 'gain must be >= 0, got ' + String(gain))
  if (fadeIn < 0 || fadeOut < 0) throw new AudioPrimitiveError('E_AUDIO_FADE', 'fade seconds must be >= 0')
  if (fadeIn + fadeOut > durationSeconds) {
    throw new AudioPrimitiveError(
      'E_AUDIO_FADE_OVERLAP',
      'fadeIn ' + fadeIn + 's + fadeOut ' + fadeOut + 's exceed duration ' + durationSeconds + 's; shorten one of them'
    )
  }
  if (at < 0 || at > durationSeconds) return 0
  let k = 1
  if (fadeIn > 0 && at < fadeIn) k = at / fadeIn
  const fadeOutStart = durationSeconds - fadeOut
  if (fadeOut > 0 && at > fadeOutStart) k = Math.min(k, (durationSeconds - at) / fadeOut)
  return gain * Math.max(0, Math.min(1, k))
}

export interface MixTrack {
  gain?: number
  startSeconds: number
  durationSeconds: number
  fadeInSeconds?: number
  fadeOutSeconds?: number
}

/** 混音求和：所有轨在同一时刻的包络和。顺序无关（纯加法），因此打乱声明顺序不改变结果。 */
export function mixLevelAt(tracks: readonly MixTrack[], at: number): number {
  if (!Array.isArray(tracks)) throw new AudioPrimitiveError('E_AUDIO_TRACKS', 'tracks must be an array')
  if (!Number.isFinite(at)) throw new AudioPrimitiveError('E_AUDIO_SECONDS', 'at must be finite, got ' + String(at))
  let sum = 0
  for (const [i, t] of tracks.entries()) {
    if (!Number.isFinite(t.startSeconds) || !Number.isFinite(t.durationSeconds) || t.durationSeconds <= 0) {
      throw new AudioPrimitiveError(
        'E_AUDIO_TRACK',
        'tracks[' + i + '] needs finite startSeconds and positive durationSeconds'
      )
    }
    const local = at - t.startSeconds
    if (local < 0 || local > t.durationSeconds) continue
    sum += envelopeAt({
      durationSeconds: t.durationSeconds,
      at: local,
      ...(t.gain === undefined ? {} : { gain: t.gain }),
      ...(t.fadeInSeconds === undefined ? {} : { fadeInSeconds: t.fadeInSeconds }),
      ...(t.fadeOutSeconds === undefined ? {} : { fadeOutSeconds: t.fadeOutSeconds })
    })
  }
  return sum
}
