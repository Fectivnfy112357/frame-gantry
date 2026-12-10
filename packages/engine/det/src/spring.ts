/**
 * 确定性基础 · 弹簧（原语）。
 *
 * 解析解（阻尼正弦）而不是逐帧积分：任意帧独立取回与顺序渲染得到同一个值。
 * spring-config 是它的同伴：把「手感」命名成闭集预设，给出 (frequency, damping)，
 * 参数值随预设走，因此同一个预设名在任何工程里是同一根弹簧。
 */
import { EaseError } from './ease.ts'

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

export interface SpringConfig {
  /** 预设名（闭集成员） */
  name: string
  /** 每秒振荡次数 */
  frequency: number
  /** 阻尼比 */
  damping: number
}

/**
 * 手感预设（闭集）。数值是「每秒振荡次数 + 阻尼比」这两个物理量，不是时长：
 * 时长由调用方按 fps 换算，所以同一预设换帧率不会变快或变慢。
 */
export const SPRING_PRESETS: readonly SpringConfig[] = [
  { name: 'soft', frequency: 1.2, damping: 0.55 },
  { name: 'standard', frequency: 2, damping: 0.75 },
  { name: 'snappy', frequency: 3.2, damping: 0.88 },
  { name: 'critical', frequency: 2.6, damping: 1 }
]

/** 预设名 → (frequency, damping)。未知名字抛错，不回落 standard。 */
export function springConfig(name: string): SpringConfig {
  const found = SPRING_PRESETS.find((p) => p.name === name)
  if (!found) {
    throw new EaseError(
      'E_SPRING_PRESET',
      'unknown spring preset "' + String(name) + '"; known: ' + SPRING_PRESETS.map((p) => p.name).join(', ')
    )
  }
  return { name: found.name, frequency: found.frequency, damping: found.damping }
}
