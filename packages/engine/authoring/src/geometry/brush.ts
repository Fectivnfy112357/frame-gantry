import { formPath, type PathCmd } from './path.ts'
import { buildArcLength, locateArcLength } from './arc-length.ts'
export type Point = [number, number]
type Segment = Point | [number, number, number, number] | [number, number, number, number, number, number]
export type Paint = string | string[]
export type Layer = {
  id?: string
  contour: Point[]
  colors: string[]
  opacity: number
  clips?: Point[][]
  gradient?: 'radial'
}
export const rad = Math.PI / 180
export const unit = (n: number) => Math.min(1, Math.max(0, n))
export const offset = ([x, y]: Point, dx: number, dy: number): Point => [x + dx, y + dy]
export const mix = ([x, y]: Point, [u, v]: Point, t: number): Point => [x + (u - x) * t, y + (v - y) * t]
export const samples = (n: number, fn: (t: number, i: number) => Point) =>
  Array.from({ length: n + 1 }, (_, i) => fn(i / n, i))
export const oval = (x: number, y: number, w: number, h: number) =>
  samples(48, (t) => [x + w * Math.cos(t * 2 * Math.PI), y + h * Math.sin(t * 2 * Math.PI)])
export function curve(start: Point, ...parts: Segment[]): Point[] {
  return flatten(0.09, start, parts)
}
function flatten(tolerance: number, start: Point, parts: Segment[]): Point[] {
  const cmds: PathCmd[] = [['M', ...start]]
  for (const v of parts) {
    if (v.length === 2) cmds.push(['L', ...v])
    else if (v.length === 4) cmds.push(['Q', ...v])
    else cmds.push(['C', ...v])
  }
  return formPath({ cmds, tolerance }).points.map(({ x, y }) => [x, y])
}
// 宽度按弧长插值，曲线细分密度变化不会挪动衣褶和饰边。
export function measure(line: Point[]) {
  const table = buildArcLength(Math.max(0, line.length - 1), (i) =>
    Math.hypot(line[i + 1]![0] - line[i]![0], line[i + 1]![1] - line[i]![1])
  )
  const arc = table ? [0, ...table.ends] : Array<number>(line.length).fill(0)
  const length = table?.total ?? 0
  function at(t: number): Point {
    if (!table) return [...line[0]!]
    const hit = locateArcLength(table, unit(t))
    return mix(line[hit.index]!, line[hit.index + 1]!, hit.t)
  }
  return { arc, length, at }
}
export function strip(line: Point[], width: number | number[]) {
  const { arc, length } = measure(line)
  const a: Point[] = [],
    b: Point[] = []
  for (const [i, p] of line.entries()) {
    const [x, y] = line[i - 1] ?? p,
      [u, v] = line[i + 1] ?? p
    let w: number
    if (typeof width === 'number') w = width
    else {
      const k = (arc[i]! / (length || 1)) * (width.length - 1),
        j = Math.floor(k)
      w = width[j]! + ((width[j + 1] ?? width[j]!) - width[j]!) * (k - j)
    }
    const r = (0.5 * w) / (Math.hypot(v - y, u - x) || 1)
    a.push(offset(p, (v - y) * r, (x - u) * r))
    b.push(offset(p, (y - v) * r, (u - x) * r))
  }
  return a.concat(b.reverse())
}
export type Transform = (p: Point) => Point
export function basis(center: Point, angle = 0, sx = 1, sy = sx): Transform {
  const c = Math.cos(angle * rad),
    s = Math.sin(angle * rad)
  return ([x, y]) => offset(center, x * sx * c - y * sy * s, x * sx * s + y * sy * c)
}
export class Brush {
  layers: Layer[]
  map: Transform
  masks: Point[][]
  constructor(layers: Layer[], map: Transform = (p) => p, masks: Point[][] = []) {
    this.layers = layers
    this.map = map
    this.masks = masks
  }
  local(p: Point, angle = 0, sx = 1, sy = sx) {
    const tr = basis(p, angle, sx, sy)
    return new Brush(this.layers, (v) => this.map(tr(v)), this.masks)
  }
  clip(shape: Point[]) {
    return new Brush(this.layers, this.map, [...this.masks, shape.map(this.map)])
  }
  /** 以投影后的像素偏差控制细分，局部坐标可包含旋转、镜像和非等比缩放。 */
  path(start: Point, ...parts: Segment[]) {
    const [x, y] = this.map([0, 0])
    const length = ([u, v]: Point) => Math.hypot(u - x, v - y)
    const scale = Math.hypot(length(this.map([1, 0])), length(this.map([0, 1])))
    return flatten(0.25 / Math.max(scale, 0.001), start, parts)
  }
  /** 直线或极短曲线也必须经过每一个压力节点，否则两端收尖会使整笔消失。 */
  stroke(color: Paint, points: Point[], pressure: number[], opacity = 1) {
    if (points.length < 2 || pressure.length < 2) return
    const { arc, length, at } = measure(points)
    if (!length) return
    const knots = new Set(arc.map((s) => s / length))
    pressure.forEach((_, i) => knots.add(i / (pressure.length - 1)))
    this.line(color, [...knots].sort((a, b) => a - b).map(at), pressure, opacity)
  }
  glow(color: string, center: Point, rx: number, ry: number, opacity = 1) {
    if (opacity <= 0 || rx <= 0 || ry <= 0) return
    const rgb = color.slice(1)
    this.layers.push({
      contour: oval(...center, rx, ry).map(this.map),
      colors: ['#' + rgb, '#' + rgb + '66', '#' + rgb + '19', '#' + rgb + '00'],
      gradient: 'radial',
      opacity,
      clips: this.masks.length ? this.masks : undefined
    })
  }
  fill(color: Paint, shape: Point[], opacity = 1) {
    if (shape.length < 3 || opacity <= 0) return
    this.layers.push({
      contour: shape.map(this.map),
      colors: typeof color === 'string' ? [color] : color,
      opacity,
      clips: this.masks.length ? this.masks : undefined
    })
  }
  line(color: Paint, points: Point[], width: number | number[], opacity = 1) {
    if (points.length >= 2) this.fill(color, strip(points, width), opacity)
  }
  shape(color: Paint, points: Point[], edge: string, width = 0.85) {
    this.fill(color, points)
    this.line(edge, [...points, points[0]!], width)
  }
}
