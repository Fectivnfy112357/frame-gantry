type Point = readonly [number, number]
type Ring = readonly Point[]
type Rule = 'nonzero' | 'evenodd'

/** Evaluate a directed boundary in canonical bottom-to-top order. */
export function contourCrossingX(a: Point, b: Point, y: number): number {
  const [lo, hi] = a[1] < b[1] ? [a, b] : [b, a]
  if (y === lo[1]) return lo[0]
  if (y === hi[1]) return hi[0]
  const rise = hi[1] - lo[1]
  const t = Number.isFinite(rise) ? (y - lo[1]) / rise : (y / 2 - lo[1] / 2) / (hi[1] / 2 - lo[1] / 2)
  const width = hi[0] - lo[0]
  return Number.isFinite(width) ? lo[0] + width * t : lo[0] * (1 - t) + hi[0] * t
}

/** Find the first represented center on/after a half-open span fence. */
export function firstContourSample(size: number, bound: number, centerAt: (i: number) => number, hint?: number) {
  let lo = 0
  let hi = size
  if (hint !== undefined && Number.isSafeInteger(hint)) {
    const i = Math.max(0, Math.min(hint, size))
    if (i < size && centerAt(i) < bound) lo = i + 1
    else if (i > 0 && centerAt(i - 1) >= bound) hi = i - 1
    else return i
  }
  while (lo < hi) {
    const mid = lo + Math.floor((hi - lo) / 2)
    if (centerAt(mid) < bound) lo = mid + 1
    else hi = mid
  }
  return lo
}

/** Intersect directed rings against a scan row. Span starts are included, ends are excluded. */
export function prepareContourSpans(rings: readonly Ring[], rule: Rule, crossX = contourCrossingX) {
  const crossings: { x: number; delta: number }[] = []
  return (y: number, consume: (start: number, end: number) => void): boolean => {
    crossings.length = 0
    for (const ring of rings) {
      let a = ring[ring.length - 1]!
      for (const b of ring) {
        if (a[1] > y !== b[1] > y) {
          const x = crossX(a, b, y)
          if (!Number.isFinite(x)) return false
          crossings.push({ x, delta: b[1] > a[1] ? 1 : -1 })
        }
        a = b
      }
    }
    consumeContourCrossings(crossings, rule, consume)
    return true
  }
}

/** Resolve a row of already computed intersections using the same fill policy. */
export function consumeContourCrossings(
  crossings: { x: number; delta: number }[],
  rule: Rule,
  consume: (start: number, end: number) => void
) {
  crossings.sort((a, b) => a.x - b.x)
  let state = 0
  let start = 0
  for (let i = 0; i < crossings.length;) {
    const x = crossings[i]!.x
    const before = state
    do {
      const { delta } = crossings[i++]!
      state = rule === 'evenodd' ? state ^ 1 : state + delta
    } while (crossings[i]?.x === x)
    if (!before && state) start = x
    if (before && !state) consume(start, x)
  }
}
