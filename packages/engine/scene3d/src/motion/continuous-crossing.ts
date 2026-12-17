export interface DescendingGapSpan {
  from: number
  to: number
  /** Caller must establish a strictly decreasing signed gap over the entire span. */
  gap: (seconds: number) => number
}

/** Enter the nonpositive side in a certified span; a zero at the right edge is owned by the next span. */
export function descendingGapEntry({ from, to, gap }: DescendingGapSpan) {
  if (!Number.isFinite(from) || !Number.isFinite(to) || !(from < to) || !Number.isFinite(to - from))
    throw new Error('E_CONTACT_BRACKET: invalid time range')
  function sample(seconds: number) {
    const value = gap(seconds)
    if (!Number.isFinite(value)) throw new Error('E_CONTACT_BRACKET: non-finite gap')
    return value
  }
  let outside = from
  let inside = to
  let outsideGap = sample(from)
  let insideGap = sample(to)
  if (!(outsideGap > insideGap)) throw new Error('E_CONTACT_BRACKET: span is not descending')
  if (outsideGap < 0 || insideGap >= 0) return null
  if (outsideGap === 0) return { seconds: from, residual: 0, iterations: 0 }
  // Exhaust the finite binary64 range even when a valid entry lies near zero.
  const maxIterations = 2200
  for (let iterations = 0; iterations < maxIterations; iterations++) {
    const mid = outside + (inside - outside) / 2
    if (mid === outside || mid === inside) {
      if (inside === to) throw new Error('E_CONTACT_BRACKET: interior entry aliases the right edge')
      return { seconds: inside, residual: insideGap, iterations }
    }
    const value = sample(mid)
    if (value > outsideGap || value < insideGap) throw new Error('E_CONTACT_BRACKET: contradictory gap samples')
    if (value === 0) return { seconds: mid, residual: 0, iterations: iterations + 1 }
    if (value > 0) {
      outside = mid
      outsideGap = value
    } else {
      inside = mid
      insideGap = value
    }
  }
  throw new Error('E_CONTACT_BRACKET: iteration limit exceeded')
}
