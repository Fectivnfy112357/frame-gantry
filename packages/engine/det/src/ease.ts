/**
 * 确定性基础 · 时间、缓动、弹簧。
 *
 * 只吃 (帧号, 帧率, 参数)，不吃墙钟；弹簧用解析解，任意帧独立取回。
 * 未知缓动名抛错，不静默退回 linear。
 */

export class EaseError extends Error {
  readonly code: string
  constructor(code: string, detail: string) {
    super(code + ': ' + detail)
    this.name = 'EaseError'
    this.code = code
  }
}

export type EaseName =
  | 'linear'
  | 'quad-in'
  | 'quad-out'
  | 'quad-in-out'
  | 'cubic-in'
  | 'cubic-out'
  | 'cubic-in-out'
  | 'sine-in-out'
  | 'expo-out'
  | 'back-out'

export const EASE_NAMES: readonly EaseName[] = [
  'linear',
  'quad-in',
  'quad-out',
  'quad-in-out',
  'cubic-in',
  'cubic-out',
  'cubic-in-out',
  'sine-in-out',
  'expo-out',
  'back-out'
]

const EASE_IMPL: Record<EaseName, (t: number) => number> = {
  linear: (t) => t,
  'quad-in': (t) => t * t,
  'quad-out': (t) => 1 - (1 - t) * (1 - t),
  'quad-in-out': (t) => (t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2),
  'cubic-in': (t) => t * t * t,
  'cubic-out': (t) => 1 - Math.pow(1 - t, 3),
  'cubic-in-out': (t) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2),
  'sine-in-out': (t) => -(Math.cos(Math.PI * t) - 1) / 2,
  'expo-out': (t) => (t >= 1 ? 1 : 1 - Math.pow(2, -10 * t)),
  'back-out': (t) => {
    const c = 1.70158
    const u = t - 1
    return 1 + (c + 1) * u * u * u + c * u * u
  }
}

export function ease(name: string, t: number): number {
  const fn = EASE_IMPL[name as EaseName]
  if (typeof fn !== 'function') {
    throw new EaseError('E_EASE_UNKNOWN', 'unknown easing "' + String(name) + '"')
  }
  if (!Number.isFinite(t)) throw new EaseError('E_EASE_INPUT', 't must be finite')
  return fn(t)
}

export function timeOf(frame: number, fps: number): number {
  if (!Number.isInteger(frame) || frame < 0) throw new EaseError('E_TIME_FRAME', 'frame must be a non-negative integer')
  if (!Number.isFinite(fps) || fps <= 0) throw new EaseError('E_TIME_FPS', 'fps must be positive')
  return frame / fps
}

export function frameAt(seconds: number, fps: number): number {
  if (!Number.isFinite(seconds) || seconds < 0) throw new EaseError('E_TIME_SECONDS', 'seconds must be >= 0')
  if (!Number.isFinite(fps) || fps <= 0) throw new EaseError('E_TIME_FPS', 'fps must be positive')
  return Math.round(seconds * fps)
}

export interface SpringSpec {
  from: number
  to: number
  fps: number
  frequency: number
  damping: number
  frame: number
}

/** 解析阻尼弹簧：value(t) = to + (from − to)·e^(−ζωt)·cos(ω_d t)。 */
export function spring(spec: SpringSpec): number {
  const { from, to, fps, frequency, damping, frame } = spec
  if (fps <= 0) throw new EaseError('E_SPRING_FPS', 'fps must be positive')
  if (frequency <= 0) throw new EaseError('E_SPRING_FREQUENCY', 'frequency must be positive')
  if (damping < 0) throw new EaseError('E_SPRING_DAMPING', 'damping must be >= 0')
  if (!Number.isInteger(frame) || frame < 0) throw new EaseError('E_SPRING_FRAME', 'frame must be a non-negative integer')
  const w = 2 * Math.PI * frequency
  const t = frame / fps
  if (damping >= 1) return to + (from - to) * Math.exp(-w * damping * t)
  const wd = w * Math.sqrt(1 - damping * damping)
  return to + (from - to) * Math.exp(-w * damping * t) * Math.cos(wd * t)
}
