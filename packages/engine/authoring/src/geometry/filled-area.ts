import { consumeContourCrossings, contourCrossingX } from '@framegantry/det'

type Point = readonly [number, number]
type Segment = { a: Point; b: Point; delta: 1 | -1 }
type Rule = 'nonzero' | 'evenodd'
type Span = readonly [left: Segment, right: Segment]
type Band = { lo: number; hi: number; w0: number; w1: number; start: number; end: number; spans: Span[] }

export const filledSpanAt = ([l, r]: Span, y: number): readonly [number, number] => [xAt(l, y), xAt(r, y)]

const xAt = (e: Segment, y: number) => contourCrossingX(e.a, e.b, y)

/**
 * Integrate the same half-open spans used by the outline coverage reader.
 * Within a slab, crossings retain order and covered width is affine, so one
 * midpoint integrates it exactly (for the already flattened outline).
 */
export function filledArea(rings: readonly (readonly Point[])[], rule: Rule): number {
  return scan(rings, rule)
}

/** Record the width distribution of the same filled area for inverse-area sampling. */
export function filledBands(rings: readonly (readonly Point[])[], rule: Rule, spend?: () => void) {
  const bands: Band[] = []
  const area = scan(rings, rule, bands, spend)
  return { area, bands }
}

function scan(rings: readonly (readonly Point[])[], rule: Rule, bands?: Band[], spend?: () => void): number {
  const edges: Segment[] = []
  const cuts = new Set<number>()
  for (const ring of rings) {
    let previous = ring.at(-1)
    for (const p of ring) {
      spend?.()
      const q = previous!
      cuts.add(p[1])
      if (p[1] !== q[1]) edges.push(p[1] < q[1] ? { a: p, b: q, delta: -1 } : { a: q, b: p, delta: 1 })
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
      spend?.()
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
  const active: Segment[] = []
  const crossings: { x: number; delta: number; edge: Segment }[] = []
  let next = 0
  for (let i = 1; i < rows.length; i++) {
    const first = rows[i - 1]!,
      last = rows[i]!
    const span = last - first
    const mid = first + span / 2
    if (!(first < mid && mid < last)) return NaN
    while (next < edges.length && edges[next]!.a[1] <= mid) active.push(edges[next++]!)
    crossings.length = 0
    let retained = 0
    for (const edge of active) {
      spend?.()
      if (edge.b[1] <= mid) continue
      const x = xAt(edge, mid)
      if (!Number.isFinite(x)) return NaN
      crossings.push({ x, delta: edge.delta, edge })
      active[retained++] = edge
    }
    active.length = retained
    const start = area
    let w0 = 0
    let w1 = 0
    let crossing = 0
    const spans: Span[] | undefined = bands && []
    consumeContourCrossings(crossings, rule, (lo, hi) => {
      area += (hi - lo) * span
      if (!spans) return
      // The order is fixed inside this band because edge crossings made cuts.
      while (crossings[crossing]!.x < lo) crossing++
      const left = crossings[crossing]!.edge
      while (crossings[crossing]!.x < hi) crossing++
      const right = crossings[crossing]!.edge
      spans.push([left, right])
      // At a fence, edges can meet with round-off.
      w0 += Math.max(0, xAt(right, first) - xAt(left, first))
      w1 += Math.max(0, xAt(right, last) - xAt(left, last))
    })
    if (bands && spans && area > start) {
      if (!Number.isFinite(w0 + w1) || !(w0 + w1 > 0)) return NaN
      bands.push({ lo: first, hi: last, w0, w1, start, end: area, spans })
    }
  }
  return area
}
