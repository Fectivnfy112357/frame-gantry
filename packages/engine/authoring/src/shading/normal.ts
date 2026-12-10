/**
 * 内向法向与「到环的距离」：shading 与 geometry 都要用，放在这里避免 shading 反向 import 组件层。
 */
import { at, type Poly, type Pt } from '../types.ts'
import { pointLineDistance, pointInPoly } from '../geometry/geom.ts'

export function distanceToRing(p: Pt, poly: readonly Pt[]): number {
  let best = Infinity
  for (let i = 0; i < poly.length; i++) {
    const d = pointLineDistance(p, at(poly, i), at(poly, (i + 1) % poly.length))
    if (d < best) best = d
  }
  return best
}

/** 最近边的法向，朝多边形内部。 */
export function inwardNormal(p: Pt, poly: readonly Pt[]): { x: number; y: number } {
  let best = Infinity
  let normal = { x: 0, y: -1 }
  for (let i = 0; i < poly.length; i++) {
    const a = at(poly, i)
    const b = at(poly, (i + 1) % poly.length)
    const d = pointLineDistance(p, a, b)
    if (d < best - 1e-12) {
      best = d
      const dx = b.x - a.x
      const dy = b.y - a.y
      const len = Math.hypot(dx, dy) || 1
      const n1 = { x: dy / len, y: -dx / len }
      // 探针必须从**边上的最近点**出发：从 p 出发时无论朝哪都还在多边形内部，方向判不出来。
      const t = ((p.x - a.x) * dx + (p.y - a.y) * dy) / (len * len)
      const clamped = t < 0 ? 0 : t > 1 ? 1 : t
      const q = { x: a.x + dx * clamped, y: a.y + dy * clamped }
      const probe = { x: q.x + n1.x * 1e-6, y: q.y + n1.y * 1e-6 }
      normal = pointInPoly(probe, poly) ? n1 : { x: -n1.x, y: -n1.y }
    }
  }
  return normal
}

export function ringArea(poly: Poly): number {
  let s = 0
  for (let i = 0; i < poly.length; i++) {
    const a = at(poly, i)
    const b = at(poly, (i + 1) % poly.length)
    s += a.x * b.y - b.x * a.y
  }
  return Math.abs(s) / 2
}
