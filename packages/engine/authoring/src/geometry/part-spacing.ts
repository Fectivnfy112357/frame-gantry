interface PolarPoint {
  r: number
  phase: number
}

/** Keep each polar radius fixed; move the azimuth only when its worst neighbor gap improves. */
export function balancePhases<T extends PolarPoint>(points: T[], aspect: number) {
  if (points.length < 2) return
  const step = Math.min(0.18, 2 / Math.sqrt(points.length)) / 3
  const basis = points.map((p) => p.phase)
  const position = (p: PolarPoint, phase: number) => [p.r * Math.cos(phase), p.r * Math.sin(phase) * aspect] as const
  const xy = points.map((p) => position(p, p.phase))
  const near = (index: number, [x, y]: readonly [number, number]) => {
    let nearest = Infinity
    for (let k = 0; k < xy.length; k++) {
      if (k === index) continue
      const [a, b] = xy[k]!
      nearest = Math.min(nearest, (x - a) ** 2 + (y - b) ** 2)
    }
    return nearest
  }
  for (let pass = 0; pass < 2; pass++) {
    for (let j = 0; j < points.length; j++) {
      const i = pass === 0 ? j : points.length - 1 - j
      const point = points[i]!
      let score = near(i, xy[i]!)
      for (const move of [-1, 1, -2, 2, -3, 3]) {
        const phase = basis[i]! + step * move
        const at = position(point, phase)
        const candidate = near(i, at)
        if (candidate > score) {
          point.phase = phase
          xy[i] = at
          score = candidate
        }
      }
    }
  }
}
