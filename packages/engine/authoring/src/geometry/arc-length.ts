/** Arc length of sampled segments, in the caller's distance unit and original segment order. */
interface ArcLengthTable {
  readonly ends: Float64Array
  readonly total: number
  readonly first: number
  readonly last: number
}

/** Zero-length segments retain their indices. Undefined means no finite, positive arc. */
export function buildArcLength(
  segmentCount: number,
  segmentLength: (index: number) => number
): ArcLengthTable | undefined {
  const ends = new Float64Array(segmentCount)
  let total = 0
  let first = -1
  let last = -1
  for (let i = 0; i < segmentCount; i++) {
    const length = segmentLength(i)
    if (!Number.isFinite(length) || length < 0) return undefined
    total += length
    ends[i] = total
    if (length > 0) {
      if (first < 0) first = i
      last = i
    }
  }
  return first < 0 || !Number.isFinite(total) ? undefined : { ends, total, first, last }
}

/**
 * Locate a validated fraction in [0,1]. Endpoints select the first/last nonzero segment.
 * An exact interior join selects the incoming segment, not a subsequent zero-length segment.
 */
export function locateArcLength(table: ArcLengthTable, fraction: number): { index: number; t: number } {
  if (fraction === 0) return { index: table.first, t: 0 }
  if (fraction === 1) return { index: table.last, t: 1 }
  const target = fraction * table.total
  const { index, start, end } = arcSegmentAt(table, target)
  // Use exact bounds, not a world-unit epsilon. The lower bound above picks the
  // first segment reaching target even if adjacent distances compare equal.
  return { index, t: target <= start ? 0 : target >= end ? 1 : (target - start) / (end - start) }
}

/** Absolute distance; a spatial route uses the outgoing tangent at an exact corner. */
export function arcSegmentAt(
  table: ArcLengthTable,
  distance: number,
  join: 'incoming' | 'outgoing' = 'incoming'
): { index: number; start: number; end: number } {
  let lo = table.first
  let hi = table.last
  while (lo < hi) {
    const mid = lo + Math.floor((hi - lo) / 2)
    const end = table.ends[mid]!
    if (end < distance || (end === distance && join === 'outgoing')) lo = mid + 1
    else hi = mid
  }
  return { index: lo, start: lo === 0 ? 0 : table.ends[lo - 1]!, end: table.ends[lo]! }
}
