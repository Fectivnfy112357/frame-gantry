export type Tone = [number, number, number]
import { formPath, type PathCmd } from '../geometry/path.ts'

export type P = [number, number]
type Seg = P | [number, number, number, number] | [number, number, number, number, number, number]
type Paint = string | string[]
export interface Layer {
  contour: P[]
  colors: string[]
  opacity: number
  screen?: Tone | Tone[]
}
export const ink = '#242036'
export const indigo = '#303061'
export const seam = '#534c79'
export const skin = ['#fff9f2', '#fff1ea']
export const rose = '#ebaab0'
export const snow = ['#ffffff', '#eceeff']
export const sky = ['#a5f1ff', '#65b9ff', '#4279f4']
export const blue = ['#589bff', '#2154cc']
export const night = ['#191633', '#38335c', '#211f40']
export const gold = ['#ffff87', '#ffd337', '#e3932e']
export const at = ([x, y]: P, dx: number, dy: number): P => [x + dx, y + dy]
export function path(start: P, ...parts: Seg[]): P[] {
  const cmds: PathCmd[] = [['M', ...start]]
  for (const p of parts) {
    if (p.length === 2) cmds.push(['L', ...p])
    else if (p.length === 4) cmds.push(['Q', ...p])
    else cmds.push(['C', ...p])
  }
  return formPath({ cmds, tolerance: 0.065 }).points.map((p) => [p.x, p.y])
}
export function oval(x: number, y: number, rx: number, ry: number): P[] {
  return Array.from({ length: 40 }, (_, i) => [
    x + rx * Math.cos((i * Math.PI) / 20),
    y + ry * Math.sin((i * Math.PI) / 20)
  ])
}
// 以弧长控制线宽，左右轮廓可以独立收尖。
export function band(points: P[], left: number[], right = left, closed = false): P[] {
  const n = points.length
  const sums = [0]
  for (let i = 1; i < n; i++) {
    const [x, y] = points[i]!,
      [a, b] = points[i - 1]!
    sums.push(sums[i - 1]! + Math.hypot(x - a, y - b))
  }
  const edge = (widths: number[], sign: number) =>
    points.map(([x, y], i): P => {
      const [a, b] = points[closed ? (i + n - 1) % n : Math.max(0, i - 1)]!,
        [c, d] = points[closed ? (i + 1) % n : Math.min(n - 1, i + 1)]!
      const t = ((widths.length - 1) * sums[i]!) / (sums[n - 1] || 1)
      const j = Math.floor(t),
        w = widths[j]!
      const k = (sign * (w + ((widths[j + 1] ?? w) - w) * (t - j))) / (Math.hypot(c - a, d - b) || 1)
      return [x - (d - b) * k, y + (c - a) * k]
    })
  const l = edge(left, 1),
    r = edge(right, -1)
  if (closed) {
    l.push(l[0]!)
    r.push(r[0]!)
  }
  return [...l, ...r.reverse()]
}
export function brush(layers: Layer[], origin: P, angle = 0, sx = 1, sy = sx) {
  const r = (angle * Math.PI) / 180,
    c = Math.cos(r),
    s = Math.sin(r)
  const world = ([x, y]: P): P => at(origin, x * sx * c - y * sy * s, x * sx * s + y * sy * c)
  const fill = (color: Paint, points: P[], opacity = 1) => {
    layers.push({ contour: points.map(world), colors: typeof color === 'string' ? [color] : color, opacity })
  }
  const shape = (color: Paint, points: P[], w = 0.76, line = ink) => {
    fill(color, points)
    if (w > 0) fill(line, band(points, [w / 2], [w / 2], true))
  }
  const stroke = (color: Paint, width: number | number[], points: P[], opacity = 1) => {
    fill(color, band(points, typeof width === 'number' ? [width / 2] : width.map((x) => x / 2)), opacity)
  }
  return { world, fill, shape, stroke }
}
export function along(layers: Layer[], a: P, b: P, span: number) {
  const dx = b[0] - a[0],
    dy = b[1] - a[1]
  return brush(layers, a, (-Math.atan2(dx, dy) * 180) / Math.PI, 1, Math.hypot(dx, dy) / span)
}
