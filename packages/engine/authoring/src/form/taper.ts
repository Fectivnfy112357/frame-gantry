/**
 * form.taper —— 束带：从 A 到 B 的一条带，给起止宽度、弯曲量、端头形状。
 *
 * 画发缕、睫毛、眉、唇线、颈、四肢都用它：这些东西的共同点是「沿一条走势，宽度渐变」，
 * 而不是「一串顶点坐标」。中心线是二次贝塞尔（复用 flattenQuad 的容差细分），
 * 宽度沿弧长线性插值，端头三种收口。
 *
 * 宽度是**整条带的宽度**（不是半径）；起止用 MeasureSpec 给，可以是头高的比例，也可以是格数。
 */
import type { Vec2 } from '../geometry/vec.ts'

import { flattenQuad } from '../geometry/bezier.ts'
import { at, type Frame, type MeasureSpec, resolveMeasure, type MeasureContext } from '../layout/frame.ts'

export type CapStyle = 'flat' | 'round' | 'point'

export interface TaperSpec {
  kind: 'taper'
  from: { frame: string; u: number; v: number }
  to: { frame: string; u: number; v: number }
  /** 起点宽度 */
  w0: MeasureSpec
  /** 终点宽度 */
  w1: MeasureSpec
  /** 弯曲量：中心线中点在**垂直方向**的偏移，以起终点距离的比例给（0 = 直线） */
  bend?: number
  cap0?: CapStyle
  cap1?: CapStyle
  /** 中心线细分容差（design 单位），默认 0.6 */
  tolerance?: number
}

export interface TaperResolved {
  path: string
  length: number
  w0: number
  w1: number
}

const n3 = (v: number): string => String(Math.round(v * 1000) / 1000)

export function taperPath(
  spec: TaperSpec,
  frames: Map<string, Frame>,
  ctx: MeasureContext
): TaperResolved {
  const f0 = frames.get(spec.from.frame)
  const f1 = frames.get(spec.to.frame)
  if (!f0) throw new Error('E_FORM_TAPER: unknown frame "' + spec.from.frame + '"')
  if (!f1) throw new Error('E_FORM_TAPER: unknown frame "' + spec.to.frame + '"')
  const a = at(f0, spec.from.u, spec.from.v)
  const b = at(f1, spec.to.u, spec.to.v)
  const w0 = resolveMeasure(spec.w0, ctx)
  const w1 = resolveMeasure(spec.w1, ctx)
  if (!(w0 > 0) || !(w1 > 0)) throw new Error('E_FORM_TAPER: widths must be > 0, got (' + String(w0) + ',' + String(w1) + ')')
  const dx = b.x - a.x
  const dy = b.y - a.y
  const length = Math.hypot(dx, dy)
  if (!(length > 0)) throw new Error('E_FORM_TAPER: from and to coincide')
  const bend = spec.bend ?? 0
  // 控制点：中点沿法线偏移 bend × 长度
  const mid = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }
  const nx = -dy / length
  const ny = dx / length
  const ctrl = { x: mid.x + nx * bend * length, y: mid.y + ny * bend * length }
  // 中心线：flattenQuad 含起点不含终点，而起点会与 a 重复 —— 重复点会让首点切向退化为 0，
  // 于是首段法线为 0、左/右顶点塌成同一个点（实测束带起点会捏出一个缺口）。
  const raw = [a, ...flattenQuad(a, ctrl, b, spec.tolerance ?? 0.6), b]
  const centre: Vec2[] = []
  for (const p of raw) {
    const last = centre[centre.length - 1]
    if (!last || Math.hypot(last.x - p.x, last.y - p.y) > 1e-6) centre.push(p)
  }
  if (centre.length < 2) throw new Error('E_FORM_TAPER: centreline collapsed (from and to are the same point)')
  const m = centre.length
  const left: Vec2[] = []
  const right: Vec2[] = []
  for (let i = 0; i < m; i++) {
    const p = centre[i] as Vec2
    const prev = centre[Math.max(0, i - 1)] as Vec2
    const next = centre[Math.min(m - 1, i + 1)] as Vec2
    const tx = next.x - prev.x
    const ty = next.y - prev.y
    const tl = Math.hypot(tx, ty) || 1
    const px = -ty / tl
    const py = tx / tl
    const t = m === 1 ? 0 : i / (m - 1)
    const half = (w0 + (w1 - w0) * t) / 2
    left.push({ x: p.x + px * half, y: p.y + py * half })
    right.push({ x: p.x - px * half, y: p.y - py * half })
  }
  const cap0 = spec.cap0 ?? 'flat'
  const cap1 = spec.cap1 ?? 'flat'
  const parts: string[] = []
  // 起点端头：从右到左绕过 c0
  const start = centre[0] as Vec2
  const t0 = tangentAt(centre, 0)
  const startPts = capPoints(cap0, start, t0, w0 / 2, -1)
  const first = startPts[0] ?? left[0]
  parts.push('M ' + n3((first as Vec2).x) + ' ' + n3((first as Vec2).y))
  for (const p of startPts.slice(1)) parts.push('L ' + n3(p.x) + ' ' + n3(p.y))
  for (const p of left) parts.push('L ' + n3(p.x) + ' ' + n3(p.y))
  const end = centre[m - 1] as Vec2
  const t1 = tangentAt(centre, m - 1)
  const endPts = capPoints(cap1, end, t1, w1 / 2, 1)
  for (const p of endPts) parts.push('L ' + n3(p.x) + ' ' + n3(p.y))
  for (let i = right.length - 1; i >= 0; i--) {
    const p = right[i] as Vec2
    parts.push('L ' + n3(p.x) + ' ' + n3(p.y))
  }
  return { path: parts.join(' ') + ' Z', length, w0, w1 }
}

/** 切向：窗口从 ±1 起放宽，直到取到非零长度（重复点/近重合点不会给出零切向）。 */
function tangentAt(pts: readonly Vec2[], i: number): Vec2 {
  for (let k = 1; k < pts.length; k++) {
    const a = pts[Math.max(0, i - k)] as Vec2
    const b = pts[Math.min(pts.length - 1, i + k)] as Vec2
    const dx = b.x - a.x
    const dy = b.y - a.y
    const l = Math.hypot(dx, dy)
    if (l > 1e-9) return { x: dx / l, y: dy / l }
  }
  return { x: 1, y: 0 }
}

/**
 * 端头采样点：从「起始侧法线」扫到「对侧」，中途经过 dir×tangent（起点朝后、终点朝前）。
 * 参数化直接写成 offset(θ) = side·cosθ + through·sinθ，θ∈(0,π)，不含两端
 * ——两端由 left/right 的首末点承担，避免重复顶点。
 */
function capPoints(style: CapStyle, c: Vec2, t: Vec2, half: number, dir: number): Vec2[] {
  if (style === 'flat') return []
  if (style === 'point') return [c]
  const out: Vec2[] = []
  const steps = 8
  const leftN = { x: -t.y, y: t.x }
  // 起点从右法线出发（逆着走向绕到左法线）；终点从左法线出发（顺着走向绕到右法线）
  const side = dir === -1 ? { x: -leftN.x, y: -leftN.y } : leftN
  const through = { x: t.x * dir, y: t.y * dir }
  for (let i = 1; i < steps; i++) {
    const th = (Math.PI * i) / steps
    const c1 = Math.cos(th)
    const s1 = Math.sin(th)
    out.push({ x: c.x + (side.x * c1 + through.x * s1) * half, y: c.y + (side.y * c1 + through.y * s1) * half })
  }
  return out
}
