/**
 * 确定性基础 · 缓动（原语）。
 *
 * 名字是闭集（EASE_NAMES）：未知名字抛错，不静默退回 linear 或 in-out——
 * 退回会把「写错名字」表现成「动效不够快」，而这类缺陷在成片里看不出来。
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
