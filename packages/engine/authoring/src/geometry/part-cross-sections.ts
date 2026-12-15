import type { Pt } from '../types.ts'

type Station = [number, number, number]
type Widths = [number, number]

// 等距单调 Hermite 插值。只在极值处设零斜率，避免直边在每个控制截面形成波纹。
export function smoothProfile(profile: Widths[]): Widths[] {
  const last = profile.length - 1
  function slope(i: number, side: 0 | 1) {
    const a = profile[i]![side] - profile[Math.max(0, i - 1)]![side]
    const b = profile[Math.min(last, i + 1)]![side] - profile[i]![side]
    if (i === 0) return b
    if (i === last) return a
    return a * b <= 0 ? 0 : (2 * a * b) / (a + b)
  }
  return Array.from({ length: 25 }, (_, j) => {
    const u = (j * last) / 24
    const i = Math.min(Math.floor(u), last - 1),
      t = u - i
    function half(side: 0 | 1) {
      const a = profile[i]![side],
        b = profile[i + 1]![side]
      return a + (b - a) * t * t * (3 - 2 * t) + t * (1 - t) * ((1 - t) * slope(i, side) - t * slope(i + 1, side))
    }
    return [half(0), half(1)]
  })
}
const capSamples = 15

// 从已经求解的两条边取截面，保留非对称、弯曲、实例缩放。端帽不占用主体的附着区间。
export function sectionFrame(points: readonly [number, number][], rounded: boolean, at: number, across: number) {
  const last = (points.length - (rounded ? capSamples : 0)) / 2 - 1
  const u = last * at
  const i = Math.min(Math.floor(u), last - 1)
  const sample = (index: number, side: number) => {
    const [ax, ay] = points[index]!,
      [bx, by] = points[points.length - 1 - index]!
    const w = (1 + side) * 0.5
    return { x: ax * w + bx * (1 - w), y: ay * w + by * (1 - w) }
  }
  const p = sample(i, across),
    q = sample(i + 1, across)
  const a = sample(i, 0),
    b = sample(i + 1, 0)
  return {
    root: { x: p.x + (u - i) * (q.x - p.x), y: p.y + (u - i) * (q.y - p.y) },
    angle: Math.atan2(b.y - a.y, b.x - a.x)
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
