/**
 * 几何底座：由 `form.path`、`path.spline`、`form.offset` 共用。
 *
 * 单独成文件只为一件事：让依赖单向（geom ← path / snap / spline / offset / boolean），
 * 不在两个算法文件之间互相 import。
 */
import { at, dist, EPS, type Poly, type Pt } from '../types.ts'

export function mid(a: Pt, b: Pt): Pt {
  return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }
}

export function pointLineDistance(p: Pt, a: Pt, b: Pt): number {
  const dx = b.x - a.x
  const dy = b.y - a.y
  const L = Math.hypot(dx, dy)
  if (L < 1e-12) return dist(p, a)
  return Math.abs((p.x - a.x) * dy - (p.y - a.y) * dx) / L
}

export function cubicAt(p0: Pt, p1: Pt, p2: Pt, p3: Pt, t: number): Pt {
  const u = 1 - t
  const a = u * u * u
  const b = 3 * u * u * t
  const c = 3 * u * t * t
  const d = t * t * t
  return { x: a * p0.x + b * p1.x + c * p2.x + d * p3.x, y: a * p0.y + b * p1.y + c * p2.y + d * p3.y }
}

export function distanceToEdge(p: Pt, a: Pt, b: Pt) {
  if ((p.x === a.x && p.y === a.y) || (p.x === b.x && p.y === b.y)) return 0
  const dx = b.x - a.x,
    dy = b.y - a.y
  const length = Math.hypot(dx, dy)
  if (length === 0) return dist(a, p)
  const u = Math.min(length, Math.max(0, (p.x - a.x) * (dx / length) + (p.y - a.y) * (dy / length)))
  return Math.hypot(p.x - a.x - u * (dx / length), p.y - a.y - u * (dy / length))
}

const MAX_DEPTH = 16

/** 自适应细分三次段：追加除起点外的点。 */
export function flattenCubic(p0: Pt, p1: Pt, p2: Pt, p3: Pt, tol: number, out: Pt[], depth = 0): void {
  // 延长线上的控制点可能让路径回折越过端点，须测到有限弦段的距离。
  const flat = distanceToEdge(p1, p0, p3) + distanceToEdge(p2, p0, p3)
  if (flat <= tol || depth >= MAX_DEPTH) {
    out.push(p3)
    return
  }
  const p01 = mid(p0, p1)
  const p12 = mid(p1, p2)
  const p23 = mid(p2, p3)
  const p012 = mid(p01, p12)
  const p123 = mid(p12, p23)
  const p0123 = mid(p012, p123)
  flattenCubic(p0, p01, p012, p0123, tol, out, depth + 1)
  flattenCubic(p0123, p123, p23, p3, tol, out, depth + 1)
}

/** 折线长度；closed 为真时把末点→首点算进去（隐式闭合）。 */
export function polylineLength(points: readonly Pt[], closed = false): number {
  let sum = 0
  for (let i = 1; i < points.length; i++) sum += dist(at(points, i - 1), at(points, i))
  if (closed && points.length > 1) sum += dist(at(points, points.length - 1), at(points, 0))
  return sum
}

export function dedupe(points: Poly): Poly {
  const out: Poly = []
  for (const p of points) {
    const last = out[out.length - 1]
    if (!last || Math.abs(last.x - p.x) > 1e-12 || Math.abs(last.y - p.y) > 1e-12) out.push(p)
  }
  return out
}

/** 射线法；点在边上算「内」（吸附时的 L 角选择需要这个口径）。 */
export function pointInPoly(p: Pt, poly: readonly Pt[]): boolean {
  for (let i = 0; i < poly.length; i++) {
    const a = at(poly, i)
    const b = at(poly, (i + 1) % poly.length)
    if (
      pointLineDistance(p, a, b) < EPS &&
      Math.min(a.x, b.x) - EPS <= p.x &&
      p.x <= Math.max(a.x, b.x) + EPS &&
      Math.min(a.y, b.y) - EPS <= p.y &&
      p.y <= Math.max(a.y, b.y) + EPS
    ) {
      return true
    }
  }
  let inside = false
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const a = at(poly, i)
    const b = at(poly, j)
    if (a.y > p.y !== b.y > p.y && p.x < ((b.x - a.x) * (p.y - a.y)) / (b.y - a.y) + a.x) inside = !inside
  }
  return inside
}
