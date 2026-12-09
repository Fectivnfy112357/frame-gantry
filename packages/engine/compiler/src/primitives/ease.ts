/**
 * 确定性基础 · 时间函数、缓动、弹簧（原语）。
 *
 * 帧是唯一时间单位：所有函数只吃 (帧号, 帧率, 参数)，不吃墙钟、不攒状态。
 * 弹簧用解析解（阻尼正弦）而不是逐帧积分：任意帧独立取回与顺序渲染得到同一个值。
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
  // 端点值取 1（t=1 恰好 1），避免「最后一帧差一点」被当成未完成
  'expo-out': (t) => (t >= 1 ? 1 : 1 - Math.pow(2, -10 * t)),
  'back-out': (t) => {
    const c = 1.70158
    const u = t - 1
    return 1 + (c + 1) * u * u * u + c * u * u
  }
}

/** 未知名字抛错：不静默退回 linear（退回会让「写错名字」表现成「动效不够快」）。 */
export function ease(name: string, t: number): number {
  const fn = EASE_IMPL[name as EaseName]
  if (typeof fn !== 'function') {
    throw new EaseError('E_EASE_UNKNOWN', 'unknown easing "' + String(name) + '"; known: ' + EASE_NAMES.join(', '))
  }
  if (!Number.isFinite(t)) throw new EaseError('E_EASE_INPUT', 't must be finite, got ' + String(t))
  return fn(t)
}

/** 帧号 → 秒：全片唯一的时间换算，避免每个组件各写一份除法（fps=0 会静默产出 Infinity）。 */
export function timeOf(frame: number, fps: number): number {
  if (!Number.isInteger(frame) || frame < 0) throw new EaseError('E_TIME_FRAME', 'frame must be a non-negative integer')
  if (!Number.isFinite(fps) || fps <= 0) throw new EaseError('E_TIME_FPS', 'fps must be a positive number')
  return frame / fps
}

export function frameAt(seconds: number, fps: number): number {
  if (!Number.isFinite(seconds) || seconds < 0) {
    throw new EaseError('E_TIME_SECONDS', 'seconds must be a non-negative number')
  }
  if (!Number.isFinite(fps) || fps <= 0) throw new EaseError('E_TIME_FPS', 'fps must be a positive number')
  return Math.round(seconds * fps)
}

export interface SpringSpec {
  from: number
  to: number
  fps: number
  /** 每秒振荡次数（0.5–4 常见） */
  frequency: number
  /** 0 = 无阻尼（永不收敛），越大收敛越快；>= 1 为过阻尼 */
  damping: number
  /** 从起点算起的帧号（0 起） */
  frame: number
}

/**
 * 解析弹簧：value(t) = to + (from − to) · e^(−ζωt) · cos(ω_d t)，ω = 2πf，ω_d = ω√(1−ζ²)。
 * 阻尼 >= 1 时退成纯指数逼近（过阻尼），不产生复数。
 */
export function spring(spec: SpringSpec): number {
  const { from, to, fps, frequency, damping, frame } = spec
  for (const [k, v] of Object.entries({ from, to, fps, frequency, damping })) {
    if (!Number.isFinite(v)) throw new EaseError('E_SPRING_INPUT', k + ' must be finite, got ' + String(v))
  }
  if (fps <= 0) throw new EaseError('E_SPRING_FPS', 'fps must be positive')
  if (frequency <= 0) throw new EaseError('E_SPRING_FREQUENCY', 'frequency must be positive')
  if (damping < 0) throw new EaseError('E_SPRING_DAMPING', 'damping must be >= 0')
  if (!Number.isInteger(frame) || frame < 0) {
    throw new EaseError('E_SPRING_FRAME', 'frame must be a non-negative integer')
  }
  const w = 2 * Math.PI * frequency
  const t = frame / fps
  if (damping >= 1) return to + (from - to) * Math.exp(-w * damping * t)
  const wd = w * Math.sqrt(1 - damping * damping)
  return to + (from - to) * Math.exp(-w * damping * t) * Math.cos(wd * t)
}
