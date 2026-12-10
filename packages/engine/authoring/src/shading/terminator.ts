/**
 * cel.shade 的「光向分界」模式：按格心相对部件中心的投影给档位。
 *
 * 旧实现（shade.ts）给整个区域一个档位，于是作者画的矩形区域就成了矩形色块；
 * 这里把判定下放到每一格：t = dot(格心 − 部件中心, 光向) / 半径，
 * t > hi 提亮、t < lo 压暗，中间保持基档。分界仍然硬（cel 风格要硬），
 * 但分界的方向由光向决定，不依赖作者画得准不准。
 */
import type { Vec2 } from '../geometry/vec.ts'
import { norm } from '../geometry/vec.ts'

export interface TerminatorSpec {
  /** 部件中心（design-space） */
  center: Vec2
  /** 虚拟光向，已归一化或未归一化都可 */
  light: Vec2
  /** 部件半径（design-space），用来把投影归一化到 [-1,1] */
  radius: number
  /** 提亮阈值，默认 0.30 */
  hi?: number
  /** 压暗阈值，默认 -0.35 */
  lo?: number
}

export function terminatorBias(cx: number, cy: number, spec: TerminatorSpec): number {
  const light = norm(spec.light)
  const r = spec.radius > 0 ? spec.radius : 1
  const t = ((cx - spec.center.x) * light.x + (cy - spec.center.y) * light.y) / r
  const hi = spec.hi ?? 0.3
  const lo = spec.lo ?? -0.35
  if (t > hi) return 1
  if (t < lo) return -1
  return 0
}
