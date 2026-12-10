/**
 * form.measure —— 面积 / 周长 / 包围盒 / 质心。判据与摆放都从这里取数。
 *
 * 面积用鞋带公式的带号值：正负号表示绕向，绝对值才是面积。
 * 质心用面积加权（三角扇分解），退化多边形（面积 0）报 E_FORM_DEGENERATE。
 */
import type { Vec2 } from './vec.ts'
import { dist } from './vec.ts'
import type { Polygon } from './path.ts'
import { FormError } from './bezier.ts'

export interface Measure {
  area: number
  perimeter: number
  bbox: { x: number; y: number; w: number; h: number }
  centroid: Vec2
  winding: 1 | -1
}

export function signedArea(points: readonly Vec2[]): number {
  let a = 0
  for (let i = 0; i < points.length; i++) {
    const p = points[i] as Vec2
    const q = points[(i + 1) % points.length] as Vec2
    a += p.x * q.y - q.x * p.y
  }
  return a / 2
}

export function measure(poly: Polygon): Measure {
  const pts = poly.points
  if (pts.length < 3) throw new FormError('E_FORM_DEGENERATE', 'polygon needs >= 3 points, got ' + String(pts.length))
  const area = signedArea(pts)
  if (Math.abs(area) < 1e-6) throw new FormError('E_FORM_DEGENERATE', 'polygon area is 0 (self-overlapping or collinear)')
  let perimeter = 0
  for (let i = 0; i < pts.length; i++) perimeter += dist(pts[i] as Vec2, pts[(i + 1) % pts.length] as Vec2)
  let minX = Infinity
  let minY = Infinity
  let maxX = -Infinity
  let maxY = -Infinity
  let cx = 0
  let cy = 0
  for (let i = 0; i < pts.length; i++) {
    const p = pts[i] as Vec2
    const q = pts[(i + 1) % pts.length] as Vec2
    minX = Math.min(minX, p.x)
    minY = Math.min(minY, p.y)
    maxX = Math.max(maxX, p.x)
    maxY = Math.max(maxY, p.y)
    const cross = p.x * q.y - q.x * p.y
    cx += (p.x + q.x) * cross
    cy += (p.y + q.y) * cross
  }
  const centroid = { x: cx / (6 * area), y: cy / (6 * area) }
  return {
    area: Math.abs(area),
    perimeter,
    bbox: { x: minX, y: minY, w: maxX - minX, h: maxY - minY },
    centroid,
    winding: area >= 0 ? 1 : -1
  }
}
