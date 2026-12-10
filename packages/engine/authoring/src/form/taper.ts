/**
 * form.taper —— 束带：从 A 到 B 的一条带，给起止宽度、弯曲量、端头形状。
 *
 * 这是 ribbon 的**两点特例**：脊线就是一条二次贝塞尔（一个 bend = 一个控制点）。
 * 外形与端头由 ribbon.ts 的 buildBand 统一实现，这里只负责「算脊线 + 宽度」。
 * 要 S 形（多个弯）请用 form.ribbon。
 */
import type { Vec2 } from '../geometry/vec.ts'
import { flattenQuad } from '../geometry/bezier.ts'
import { at, type Frame, type MeasureSpec, resolveMeasure, type MeasureContext } from '../layout/frame.ts'
import { buildBand, type CapStyle } from './ribbon.ts'

export type { CapStyle }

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

export function taperPath(spec: TaperSpec, frames: Map<string, Frame>, ctx: MeasureContext): TaperResolved {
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
  const mid = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }
  const ctrl = { x: mid.x + (-dy / length) * bend * length, y: mid.y + (dx / length) * bend * length }
  // 中心线：flattenQuad 含起点不含终点，而起点会与 a 重复 —— 重复点会让首点切向退化。
  const raw = [a, ...flattenQuad(a, ctrl, b, spec.tolerance ?? 0.6), b]
  const centre: Vec2[] = []
  for (const p of raw) {
    const last = centre[centre.length - 1]
    if (!last || Math.hypot(last.x - p.x, last.y - p.y) > 1e-6) centre.push(p)
  }
  if (centre.length < 2) throw new Error('E_FORM_TAPER: centreline collapsed (from and to are the same point)')
  const widths = centre.map((_, i) => w0 + ((w1 - w0) * i) / (centre.length - 1))
  return { path: buildBand(centre, widths, spec.cap0 ?? 'flat', spec.cap1 ?? 'flat'), length, w0, w1 }
}
