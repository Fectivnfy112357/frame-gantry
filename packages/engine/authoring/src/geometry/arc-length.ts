import { bisectLeft, bisectRight, bisector } from 'd3-array'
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
  // d3 的二分中点使用 (lo+hi) >>> 1，不能接受会溢出的索引。
  if (!Number.isSafeInteger(segmentCount) || segmentCount < 0 || segmentCount > 0x80000000) return undefined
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

// 归一化查询直接比较 end / total。回乘会将 7 / 25 推到折角之后，
// 或将 15 / 22 推到之前。只认精确相同的参数，不吞掉相邻可表示的采样。
const fractions = bisector<number, { fraction: number; total: number }>(
  (end, query) => end / query.total - query.fraction
)

export function locateArcLength(
  table: ArcLengthTable,
  fraction: number,
  join: 'incoming' | 'outgoing' = 'incoming'
): { index: number; t: number } {
  if (fraction === 0) return { index: table.first, t: 0 }
  if (fraction === 1) return { index: table.last, t: 1 }
  const { ends, total } = table
  const locate = join === 'incoming' ? fractions.left : fractions.right
  const index = locate(ends, { fraction, total }, table.first, table.last)
  const start = index === 0 ? 0 : ends[index - 1]!,
    end = ends[index]!
  if (fraction === start / total) return { index, t: 0 }
  if (fraction === end / total) return { index, t: 1 }
  const target = fraction * total
  return { index, t: target <= start ? 0 : target >= end ? 1 : (target - start) / (end - start) }
}

/** Absolute distance; a spatial route uses the outgoing tangent at an exact corner. */
export function arcSegmentAt(
  table: ArcLengthTable,
  distance: number,
  join: 'incoming' | 'outgoing' = 'incoming'
): { index: number; start: number; end: number } {
  const locate = join === 'outgoing' ? bisectRight : bisectLeft
  const lo = locate(table.ends, distance, table.first, table.last)
  return { index: lo, start: lo === 0 ? 0 : table.ends[lo - 1]!, end: table.ends[lo]! }
}
