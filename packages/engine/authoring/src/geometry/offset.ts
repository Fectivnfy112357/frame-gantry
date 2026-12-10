/**
 * form.offset —— 描边外扩。
 *
 * 修了两处：① 法线方向由绕向决定（镜像出来的部件绕向相反，旧实现会把它往内缩）；
 * ② miter 上限按顶点切角单独截断，尖角不再拉出长刺。
 * 仍然没有布尔自剪：凹角的环会自交，这是 form.boolean 的活，本版明确不做。
 */
import type { Vec2 } from './vec.ts'
import type { Polygon } from './path.ts'
import { signedArea } from './measure.ts'

export function offsetPolygon(poly: Polygon, delta: number, miterLimit = 3): Polygon {
  return offsetPolygonVar(poly, () => delta, miterLimit)
}

/**
 * 逐顶点变宽的外扩：回调拿到顶点序号与外法线，返回该点的外扩量。
 * 「描边沿线变粗」就靠它——同一圈描边在背光侧更重、受光侧更细。
 */
export function offsetPolygonVar(poly: Polygon, deltaAt: (i: number, outward: Vec2) => number, miterLimit = 3): Polygon {
  const pts = poly.points
  const n = pts.length
  if (n < 3) return { points: [...pts], closed: poly.closed }
  // 外法线方向：signedArea > 0 时 (dy,-dx) 指外，< 0 时相反
  const s = signedArea(pts) >= 0 ? 1 : -1
  const out: Vec2[] = []
  for (let i = 0; i < n; i++) {
    const prev = pts[(i - 1 + n) % n] as Vec2
    const cur = pts[i] as Vec2
    const next = pts[(i + 1) % n] as Vec2
    const e1 = unit({ x: cur.x - prev.x, y: cur.y - prev.y })
    const e2 = unit({ x: next.x - cur.x, y: next.y - cur.y })
    const n1 = { x: e1.y * s, y: -e1.x * s }
    const n2 = { x: e2.y * s, y: -e2.x * s }
    const sum = { x: n1.x + n2.x, y: n1.y + n2.y }
    const delta = deltaAt(i, unit(sum))
    if (Math.hypot(sum.x, sum.y) < 1e-6) {
      // 180° 折返：退化顶点，沿 n1 推
      const d0 = deltaAt(i, n1)
      out.push({ x: cur.x + n1.x * d0, y: cur.y + n1.y * d0 })
      continue
    }
    const bis = unit(sum)
    const cosHalf = Math.max(1 / miterLimit, bis.x * n1.x + bis.y * n1.y)
    const k = 1 / cosHalf
    out.push({ x: cur.x + bis.x * delta * k, y: cur.y + bis.y * delta * k })
  }
  return { points: out, closed: poly.closed }
}

function unit(v: Vec2): Vec2 {
  const l = Math.hypot(v.x, v.y)
  return l === 0 ? { x: 0, y: 0 } : { x: v.x / l, y: v.y / l }
}
