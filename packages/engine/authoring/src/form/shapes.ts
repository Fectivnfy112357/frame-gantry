/**
 * form.shapes —— 少量基础形：椭圆 / 圆角矩形 / 多边形。
 *
 * 这是「闭合外形」的唯一入口：需要一条新轮廓时，先看能不能由 profile（剖面）或
 * taper（束带）描述出来；两者都描述不了才退回这里的基础形 + 多边形。
 *
 * 椭圆用四段三次贝塞尔，K 是 90° 圆弧的控制点系数（不是 1/3、不是 0.5）。
 */
import type { Vec2 } from '../geometry/vec.ts'

export const KAPPA = 0.5522847498

export function ellipsePath(cx: number, cy: number, rx: number, ry: number): string {
  if (!(rx > 0) || !(ry > 0)) throw new Error('E_FORM_ELLIPSE: ellipse radii must be > 0, got (' + String(rx) + ',' + String(ry) + ')')
  const kx = rx * KAPPA
  const ky = ry * KAPPA
  const n = (v: number): string => String(Math.round(v * 1000) / 1000)
  return (
    'M ' + n(cx + rx) + ' ' + n(cy) +
    ' C ' + n(cx + rx) + ' ' + n(cy + ky) + ' ' + n(cx + kx) + ' ' + n(cy + ry) + ' ' + n(cx) + ' ' + n(cy + ry) +
    ' C ' + n(cx - kx) + ' ' + n(cy + ry) + ' ' + n(cx - rx) + ' ' + n(cy + ky) + ' ' + n(cx - rx) + ' ' + n(cy) +
    ' C ' + n(cx - rx) + ' ' + n(cy - ky) + ' ' + n(cx - kx) + ' ' + n(cy - ry) + ' ' + n(cx) + ' ' + n(cy - ry) +
    ' C ' + n(cx + kx) + ' ' + n(cy - ry) + ' ' + n(cx + rx) + ' ' + n(cy - ky) + ' ' + n(cx + rx) + ' ' + n(cy) +
    ' Z'
  )
}

/** 圆角矩形：四角用 KAPPA 圆弧，半径夹到短边的一半。 */
export function rrectPath(x: number, y: number, w: number, h: number, r: number): string {
  if (!(w > 0) || !(h > 0)) throw new Error('E_FORM_RRECT: w/h must be > 0')
  const rr = Math.max(0, Math.min(r, Math.min(w, h) / 2))
  if (rr <= 0.0001) return polygonPath([{ x, y }, { x: x + w, y }, { x: x + w, y: y + h }, { x, y: y + h }])
  const k = rr * KAPPA
  const n = (v: number): string => String(Math.round(v * 1000) / 1000)
  return (
    'M ' + n(x + rr) + ' ' + n(y) +
    ' L ' + n(x + w - rr) + ' ' + n(y) +
    ' C ' + n(x + w - rr + k) + ' ' + n(y) + ' ' + n(x + w) + ' ' + n(y + rr - k) + ' ' + n(x + w) + ' ' + n(y + rr) +
    ' L ' + n(x + w) + ' ' + n(y + h - rr) +
    ' C ' + n(x + w) + ' ' + n(y + h - rr + k) + ' ' + n(x + w - rr + k) + ' ' + n(y + h) + ' ' + n(x + w - rr) + ' ' + n(y + h) +
    ' L ' + n(x + rr) + ' ' + n(y + h) +
    ' C ' + n(x + rr - k) + ' ' + n(y + h) + ' ' + n(x) + ' ' + n(y + h - rr + k) + ' ' + n(x) + ' ' + n(y + h - rr) +
    ' L ' + n(x) + ' ' + n(y + rr) +
    ' C ' + n(x) + ' ' + n(y + rr - k) + ' ' + n(x + rr - k) + ' ' + n(y) + ' ' + n(x + rr) + ' ' + n(y) +
    ' Z'
  )
}

export function polygonPath(points: readonly Vec2[]): string {
  if (!Array.isArray(points) || points.length < 3) {
    throw new Error('E_FORM_POLY: polygon needs >= 3 points, got ' + String(points?.length ?? 0))
  }
  const n = (v: number): string => String(Math.round(v * 1000) / 1000)
  const [first, ...rest] = points as [Vec2, ...Vec2[]]
  let d = 'M ' + n(first.x) + ' ' + n(first.y)
  for (const p of rest) d += ' L ' + n(p.x) + ' ' + n(p.y)
  return d + ' Z'
}
