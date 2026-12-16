import type { Pt } from '../types.ts'
import { buildArcLength, locateArcLength } from './arc-length.ts'

type Station = [number, number, number]
type Widths = [number, number]

// 等距单调 Hermite 插值。只在极值处设零斜率，避免直边在每个控制截面形成波纹。
function hermite(values: number[]) {
  const last = values.length - 1
  function slope(i: number) {
    const a = values[i]! - values[Math.max(0, i - 1)]!
    const b = values[Math.min(last, i + 1)]! - values[i]!
    if (i === 0) return b
    if (i === last) return a
    return a * b <= 0 ? 0 : (2 * a * b) / (a + b)
  }
  return (fraction: number) => {
    const u = Math.max(0, Math.min(1, fraction)) * last
    const i = Math.min(Math.floor(u), last - 1),
      t = u - i
    const a = values[i]!,
      b = values[i + 1]!
    return a + (b - a) * t * t * (3 - 2 * t) + t * (1 - t) * ((1 - t) * slope(i) - t * slope(i + 1))
  }
}

export function smoothProfile(profile: Widths[]): Widths[] {
  const left = hermite(profile.map((p) => p[0])),
    right = hermite(profile.map((p) => p[1]))
  return Array.from({ length: 25 }, (_, i) => [left(i / 24), right(i / 24)])
}

export function partSpine(raw: unknown, reject: (field: string, reason: string) => never) {
  if (raw === undefined) return undefined
  if (
    !Array.isArray(raw) ||
    raw.length < 2 ||
    raw.length > 8 ||
    raw[0] !== 0 ||
    raw.some((n) => !Number.isFinite(n) || Math.abs(n) > 0.5)
  )
    return reject('spine', 'expected 2–8 lateral offsets in [-0.5,0.5] starting at zero')
  return hermite(raw)
}
const capSamples = 15
type Edge = readonly [number, number][]
const lastSection = (points: Edge, rounded: boolean) => (points.length - (rounded ? capSamples : 0)) / 2 - 1

function sectionPoint(points: Edge, index: number, across: number): Pt {
  const [ax, ay] = points[index]!,
    [bx, by] = points[points.length - 1 - index]!
  const w = (1 + across) * 0.5
  return { x: ax * w + bx * (1 - w), y: ay * w + by * (1 - w) }
}

// 从已经求解的两条边取截面，保留非对称、弯曲、实例缩放。端帽不占用主体的附着区间。
export function sectionFrame(points: Edge, rounded: boolean, at: number, across: number) {
  const last = lastSection(points, rounded)
  const u = last * at
  const i = Math.min(Math.floor(u), last - 1)
  const sample = (index: number, side: number) => sectionPoint(points, index, side)
  const p = sample(i, across),
    q = sample(i + 1, across)
  // 根仍按真实折线定位。相邻区间共享节点切向，插值向量可跨过 ±π 的角度分界。
  const tangent = (index: number) => {
    const lo = Math.max(0, index - 1),
      hi = Math.min(last, index + 1)
    const a = sample(lo, 0),
      b = sample(hi, 0)
    return { x: (b.x - a.x) / (hi - lo), y: (b.y - a.y) / (hi - lo) }
  }
  const a = tangent(i),
    b = tangent(i + 1)
  const f = u - i
  return {
    root: { x: p.x + f * (q.x - p.x), y: p.y + f * (q.y - p.y) },
    angle: Math.atan2(a.y + f * (b.y - a.y), a.x + f * (b.x - a.x))
  }
}

export function ribbonStations(contour: readonly Pt[]): Station[] {
  return Array.from({ length: contour.length / 2 }, (_, i) => {
    const a = contour[i]!,
      b = contour[contour.length - 1 - i]!
    return [(a.x + b.x) / 2, (a.y + b.y) / 2, Math.abs(a.y - b.y) / 2]
  })
}

/** Add an ellipse past the last solved cross-section. The shoulder is shared, never regenerated. */
export function roundRibbonEnd(contour: readonly Pt[], stations: readonly Station[], extent: number) {
  const last = stations.at(-1)!,
    previous = stations.at(-2)!
  const runX = last[0] - previous[0],
    runY = last[1] - previous[1],
    run = Math.hypot(runX, runY)
  const dx = runX / run,
    dy = runY / run
  const where = contour.length / 2
  const left = contour[where - 1]!
  const lateralX = left.x - last[0],
    lateralY = left.y - last[1]
  const cap = Array.from({ length: capSamples }, (_, i) => {
    const a = ((i + 1) / (capSamples + 1)) * Math.PI
    return {
      x: last[0] + dx * extent * Math.sin(a) + lateralX * Math.cos(a),
      y: last[1] + dy * extent * Math.sin(a) + lateralY * Math.cos(a)
    }
  })
  const extra = Array.from({ length: 8 }, (_, i): Station => {
    const f = (i + 1) / 8
    return [last[0] + dx * extent * f, last[1] + dy * extent * f, Math.max(1e-6, last[2] * Math.sqrt(1 - f * f))]
  })
  return { outline: [...contour.slice(0, where), ...cap, ...contour.slice(where)], stations: [...stations, ...extra] }
}

// 沿选定横向位置的实际折线量弧长。端帽和转角补面不属于可附着段。
export function arcParameter(points: Edge, rounded: boolean, across: number) {
  const last = lastSection(points, rounded)
  let previous = sectionPoint(points, 0, across)
  const table = buildArcLength(last, (i) => {
    const point = sectionPoint(points, i + 1, across)
    const span = Math.hypot(point.x - previous.x, point.y - previous.y)
    previous = point
    return span
  })
  return (t: number) => {
    if (t <= 0 || t >= 1 || !table) return t
    const { index, t: local } = locateArcLength(table, t)
    return (index + local) / last
  }
}
