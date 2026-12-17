import { prepareContourSpans } from '@framegantry/det'

type Point = readonly [number, number]
type Segment = { a: Point; b: Point }

const xAt = (e: Segment, y: number) => e.a[0] + ((e.b[0] - e.a[0]) * (y - e.a[1])) / (e.b[1] - e.a[1])

/**
 * Integrate the same half-open spans used by the outline coverage reader.
 * Within a slab, crossings retain order and covered width is affine, so one
 * midpoint integrates it exactly (for the already flattened outline).
 */
export function filledArea(rings: readonly (readonly Point[])[], rule: 'nonzero' | 'evenodd'): number {
  const edges: Segment[] = []
  const cuts = new Set<number>()
  for (const ring of rings) {
    let previous = ring.at(-1)
    for (const p of ring) {
      const q = previous!
      cuts.add(p[1])
      if (p[1] !== q[1]) edges.push(p[1] < q[1] ? { a: p, b: q } : { a: q, b: p })
      previous = p
    }
  }
  if (!edges.length) return 0
  edges.sort((a, b) => a.a[1] - b.a[1])
  for (let i = 0; i < edges.length; i++) {
    const a = edges[i]!
    for (let j = i + 1; j < edges.length; j++) {
      const b = edges[j]!
      const lo = b.a[1]
      const hi = Math.min(a.b[1], b.b[1])
      if (lo >= a.b[1]) break
      if (lo >= hi) continue
      const first = xAt(a, lo) - xAt(b, lo)
      const last = xAt(a, hi) - xAt(b, hi)
      if (!Number.isFinite(first) || !Number.isFinite(last)) return NaN
      if ((first < 0 && last > 0) || (first > 0 && last < 0)) {
        const ratio = 1 / (1 + Math.abs(last / first))
        const y = lo + (hi - lo) * ratio
        if (!(y > lo && y < hi)) return NaN
        cuts.add(y)
      }
    }
  }
  let area = 0
  const rows = [...cuts].sort((a, b) => a - b)
  const spans = prepareContourSpans(rings, rule)
  for (let i = 1; i < rows.length; i++) {
    const first = rows[i - 1]!,
      last = rows[i]!
    const span = last - first
    const mid = first + span / 2
    if (!(first < mid && mid < last)) return NaN
    if (!spans(mid, (lo, hi) => (area += (hi - lo) * span))) return NaN
  }
  return area
}
