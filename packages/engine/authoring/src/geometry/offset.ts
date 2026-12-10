/**
 * form.offset —— 描边外扩（简单做法）。
 *
 * 逐顶点沿相邻两条边的角平分线外推 delta / sin(半角)，超过 miterLimit 就截断。
 * 已知粗糙：凹角会自交、不自剪、不做 round join；demo 阶段只要「描边比填充大一圈」。
 * 凹形状的描边可能出现尖刺 —— 这是设计文档 §3.2.1 里 form.boolean/去重叠 要解决的，
 * 本版没有实现，属明确取舍。
 */
import type { Vec2 } from './vec.ts'
import type { Polygon } from './path.ts'

export function offsetPolygon(poly: Polygon, delta: number, miterLimit = 3): Polygon {
  const pts = poly.points
  const n = pts.length
  if (n < 3) return { points: [...pts], closed: poly.closed }
  const out: Vec2[] = []
  for (let i = 0; i < n; i++) {
    const prev = pts[(i - 1 + n) % n] as Vec2
    const cur = pts[i] as Vec2
    const next = pts[(i + 1) % n] as Vec2
    const e1 = unit({ x: cur.x - prev.x, y: cur.y - prev.y })
    const e2 = unit({ x: next.x - cur.x, y: next.y - cur.y })
    // 逆时针绕向时外法线为 (dy, -dx)
    const n1 = { x: e1.y, y: -e1.x }
    const n2 = { x: e2.y, y: -e2.x }
    const bis = unit({ x: n1.x + n2.x, y: n1.y + n2.y })
    const cosHalf = Math.max(0.2, bis.x * n1.x + bis.y * n1.y)
    const k = Math.min(miterLimit, 1 / cosHalf)
    out.push({ x: cur.x + bis.x * delta * k, y: cur.y + bis.y * delta * k })
  }
  return { points: out, closed: poly.closed }
}

function unit(v: Vec2): Vec2 {
  const l = Math.hypot(v.x, v.y)
  return l === 0 ? { x: 0, y: 0 } : { x: v.x / l, y: v.y / l }
}
