type Point = readonly [number, number]
type Ring = readonly Point[]
type Rule = 'nonzero' | 'evenodd'

/** Intersect directed rings against a scan row. Span starts are included, ends are excluded. */
export function prepareContourSpans(
  rings: readonly Ring[],
  rule: Rule,
  crossX = (a: Point, b: Point, y: number) => a[0] + (b[0] - a[0]) * ((y - a[1]) / (b[1] - a[1]))
) {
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
    return true
  }
}
