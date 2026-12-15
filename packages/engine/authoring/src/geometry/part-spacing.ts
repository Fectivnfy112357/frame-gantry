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

type Section = [number, number, number]
/** Sample the actual ribbon half widths, not a single radius or an adjustable exclusion preset. */
export function balanceFootprints<T extends PolarPoint & { sx: number; sy: number }>(
  points: T[],
  aspect: number,
  sections: readonly Section[],
  heading: (p: T, phase: number) => number
) {
  if (points.length < 2) return
  const sample = Array.from({ length: 5 }, (_, i) => sections[Math.round((i * (sections.length - 1)) / 4)]!)
  const step = Math.min(0.18, 2 / Math.sqrt(points.length)) / 3
  const basis = points.map((p) => p.phase)
  const place = (point: T, phase: number) => {
    const x = point.r * Math.cos(phase)
    const y = point.r * Math.sin(phase) * aspect
    const angle = heading(point, phase)
    const c = Math.cos(angle),
      s = Math.sin(angle)
    const discs = sample.map(([u, v, half]) => {
      const a = u * point.sx,
        b = v * point.sy,
        r = half * point.sy
      return [x + a * c - b * s, y + a * s + b * c, r] as const
    })
    const bound = Math.max(...discs.map(([a, b, r]) => Math.hypot(a - x, b - y) + r))
    return { x, y, discs, bound }
  }
  const placements = points.map((p) => place(p, p.phase))
  const score = (i: number, p: ReturnType<typeof place>) => {
    let overlap = 0,
      closest = Infinity
    for (const [j, q] of placements.entries()) {
      if (i === j) continue
      const root = (p.x - q.x) ** 2 + (p.y - q.y) ** 2
      closest = Math.min(closest, root)
      if (root > (p.bound + q.bound) ** 2) continue
      let penetration = 0
      for (const [x, y, r] of p.discs)
        for (const [a, b, s] of q.discs) {
          const distance = (x - a) ** 2 + (y - b) ** 2
          if (distance < (r + s) ** 2) penetration = Math.max(penetration, r + s - Math.sqrt(distance))
        }
      overlap += penetration ** 2
    }
    return { overlap, closest }
  }
  for (let pass = 0; pass < 2; pass++)
    for (let j = 0; j < points.length; j++) {
      const i = pass === 0 ? j : points.length - 1 - j
      const point = points[i]!
      let best = score(i, placements[i]!)
      for (const move of [-1, 1, -2, 2, -3, 3]) {
        const phase = basis[i]! + step * move
        const p = place(point, phase)
        const candidate = score(i, p)
        if (
          candidate.overlap < best.overlap - 1e-10 ||
          (Math.abs(candidate.overlap - best.overlap) <= 1e-10 && candidate.closest > best.closest)
        ) {
          point.phase = phase
          placements[i] = p
          best = candidate
        }
      }
    }
}
