/**
 * form.ribbon —— 带宽度沿路径的线：一条脊线（穿过 N 个控制点）+ 每点一个宽度 → 闭合外形。
 *
 * 这是「线」的通用表达：S 形发束、束鬓、发圈、水波纹、交领边都靠它。
 * taper 是它的两点特例（脊线就是一条二次贝塞尔），两者共用 buildBand，
 * 所以「中心线 + 宽度 → 轮廓 + 端头」只有一份实现。
 */
import type { Vec2 } from '../geometry/vec.ts'
import { flattenQuad } from '../geometry/bezier.ts'
import { at, type Frame, type MeasureSpec, resolveMeasure, type MeasureContext } from '../layout/frame.ts'

export type CapStyle = 'flat' | 'round' | 'point'

/** 脊线上的一个控制点（在某个坐标系里给，不需要像素）。 */
export interface SpinePoint {
  frame: string
  u: number
  v: number
}

export interface RibbonSpec {
  kind: 'ribbon'
  /** 脊线：至少 2 个点，曲线穿过它们 */
  spine: SpinePoint[]
  /** 宽度：与 spine 等长的数组，或一个常数 */
  widths: MeasureSpec | MeasureSpec[]
  cap0?: CapStyle
  cap1?: CapStyle
  /** Catmull-Rom 张力，1 = 标准 */
  tension?: number
  /** 每段采样数，默认 8（控制点因此落在 dense[i*8] 上，宽度插值有准确锚点） */
  samples?: number
}

const n3 = (v: number): string => String(Math.round(v * 1000) / 1000)

/**
 * 中心线 + 每点宽度 → 闭合轮廓。端头三种收口。
 * **这是「线」的唯一外形实现**：taper 与 ribbon 都走这里。
 */
export function buildBand(centre: readonly Vec2[], widths: readonly number[], cap0: CapStyle = 'flat', cap1: CapStyle = 'flat'): string {
  const m = centre.length
  if (m < 2) throw new Error('E_FORM_BAND: centreline needs >= 2 points')
  if (widths.length !== m) throw new Error('E_FORM_BAND: widths length ' + widths.length + ' != centreline ' + m)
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
    const half = (widths[i] as number) / 2
    left.push({ x: p.x + px * half, y: p.y + py * half })
    right.push({ x: p.x - px * half, y: p.y - py * half })
  }
  const parts: string[] = []
  const start = centre[0] as Vec2
  const t0 = tangentAt(centre, 0)
  const startPts = capPoints(cap0, start, t0, (widths[0] as number) / 2, -1)
  const first = startPts[0] ?? left[0]
  parts.push('M ' + n3((first as Vec2).x) + ' ' + n3((first as Vec2).y))
  for (const p of startPts.slice(1)) parts.push('L ' + n3(p.x) + ' ' + n3(p.y))
  for (const p of left) parts.push('L ' + n3(p.x) + ' ' + n3(p.y))
  const end = centre[m - 1] as Vec2
  const t1 = tangentAt(centre, m - 1)
  const endPts = capPoints(cap1, end, t1, (widths[m - 1] as number) / 2, 1)
  for (const p of endPts) parts.push('L ' + n3(p.x) + ' ' + n3(p.y))
  for (let i = right.length - 1; i >= 0; i--) {
    const p = right[i] as Vec2
    parts.push('L ' + n3(p.x) + ' ' + n3(p.y))
  }
  return parts.join(' ') + ' Z'
}

/** 切向：窗口从 ±1 起放宽，直到取到非零长度（重复点不会给出零切向）。 */
export function tangentAt(pts: readonly Vec2[], i: number): Vec2 {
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

function capPoints(style: CapStyle, c: Vec2, t: Vec2, half: number, dir: number): Vec2[] {
  if (style === 'flat') return []
  if (style === 'point') return [c]
  const out: Vec2[] = []
  const steps = 8
  const leftN = { x: -t.y, y: t.x }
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

/** 均匀 Catmull-Rom（Hermite 形式）：每段 per 个采样，控制点恰好落在 i*per 上。 */
export function densify(pts: readonly Vec2[], tension: number, per: number): Vec2[] {
  const n = pts.length
  if (n < 2) throw new Error('E_FORM_RIBBON: spine needs >= 2 points')
  const get = (i: number): Vec2 => pts[Math.max(0, Math.min(n - 1, i))] as Vec2
  const out: Vec2[] = []
  for (let i = 0; i < n - 1; i++) {
    const p0 = get(i - 1)
    const p1 = get(i)
    const p2 = get(i + 1)
    const p3 = get(i + 2)
    const m1 = { x: (tension * (p2.x - p0.x)) / 2, y: (tension * (p2.y - p0.y)) / 2 }
    const m2 = { x: (tension * (p3.x - p1.x)) / 2, y: (tension * (p3.y - p1.y)) / 2 }
    for (let s = 0; s < per; s++) out.push(hermite(p1, p2, m1, m2, s / per))
  }
  out.push(get(n - 1))
  return out
}

function hermite(p1: Vec2, p2: Vec2, m1: Vec2, m2: Vec2, t: number): Vec2 {
  const t2 = t * t
  const t3 = t2 * t
  const h00 = 2 * t3 - 3 * t2 + 1
  const h10 = t3 - 2 * t2 + t
  const h01 = -2 * t3 + 3 * t2
  const h11 = t3 - t2
  return {
    x: h00 * p1.x + h10 * m1.x + h01 * p2.x + h11 * m2.x,
    y: h00 * p1.y + h10 * m1.y + h01 * p2.y + h11 * m2.y
  }
}

export interface RibbonResolved {
  path: string
  /** 控制点上的宽度（design 单位） */
  widths: number[]
  /** 脊线大概长度 */
  length: number
}

export function ribbonPath(spec: RibbonSpec, frames: Map<string, Frame>, ctx: MeasureContext): RibbonResolved {
  const pts: Vec2[] = spec.spine.map((s) => {
    const f = frames.get(s.frame)
    if (!f) throw new Error('E_FORM_RIBBON: unknown frame "' + s.frame + '"')
    return at(f, s.u, s.v)
  })
  if (pts.length < 2) throw new Error('E_FORM_RIBBON: spine needs >= 2 points, got ' + String(pts.length))
  const per = Math.max(2, Math.min(40, spec.samples ?? 8))
  const widths = Array.isArray(spec.widths)
    ? spec.widths.map((w) => resolveMeasure(w, ctx))
    : pts.map(() => resolveMeasure(spec.widths as MeasureSpec, ctx))
  if (widths.length !== pts.length) {
    throw new Error('E_FORM_RIBBON: widths length ' + widths.length + ' must equal spine points ' + pts.length)
  }
  for (const w of widths) if (!(w > 0)) throw new Error('E_FORM_RIBBON: widths must be > 0, got ' + String(w))
  const centre = densify(pts, spec.tension ?? 1, per)
  const dense: number[] = []
  for (let k = 0; k < centre.length; k++) {
    const ci = k / per
    const i = Math.min(widths.length - 1, Math.floor(ci))
    const f = Math.min(1, Math.max(0, ci - i))
    const a = widths[i] as number
    const b = widths[Math.min(widths.length - 1, i + 1)] as number
    dense.push(a + (b - a) * f)
  }
  let length = 0
  for (let i = 1; i < centre.length; i++) {
    const a = centre[i - 1] as Vec2
    const b = centre[i] as Vec2
    length += Math.hypot(b.x - a.x, b.y - a.y)
  }
  return { path: buildBand(centre, dense, spec.cap0 ?? 'flat', spec.cap1 ?? 'flat'), widths, length }
}
