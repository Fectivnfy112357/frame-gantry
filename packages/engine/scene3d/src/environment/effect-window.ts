import { ageWithinLifetime } from './particles.ts'

type Effect<T> = Readonly<{ value: T; start: number; lifetime: number }>
type WindowNode<T> = Readonly<{
  earliest: number
  latest: number
  longest: number
}> &
  ({ leaf: Effect<T> } | { left: WindowNode<T>; right: WindowNode<T> })

/**
 * Read only effects overlapping a source instant. Immutable preparation means
 * a cold, backward or repeated seek needs no playback cursor or prior frame.
 * Equal starts retain producer order from the adopted event sequence.
 */
export function prepareEffectWindow<T>(sorted: readonly Effect<T>[]) {
  for (let i = 0; i < sorted.length; i++) {
    const { start, lifetime } = sorted[i]!
    if (
      !Number.isFinite(start) ||
      !Number.isFinite(lifetime) ||
      lifetime < 0 ||
      (i > 0 && start < sorted[i - 1]!.start)
    )
      throw new Error('E_ENVIRONMENT_EFFECT_WINDOW: invalid effect interval')
  }
  // Occupancy can increase only at an event start. Find the first start
  // after each effect expires, using the same represented age as sampling
  // rather than rounding a separately constructed end time.
  const expirations = new Uint32Array(sorted.length)
  let live = 0
  let peak = 0
  for (let i = 0; i < sorted.length; i++) {
    const { start, lifetime } = sorted[i]!
    live -= expirations[i]!
    if (!ageWithinLifetime(0, lifetime)) continue
    let lo = i + 1
    let hi = sorted.length
    while (lo < hi) {
      const mid = lo + Math.floor((hi - lo) / 2)
      if (!ageWithinLifetime(sorted[mid]!.start - start, lifetime)) hi = mid
      else lo = mid + 1
    }
    if (lo < sorted.length) expirations[lo]!++
    live++
    peak = Math.max(peak, live)
  }
  function build(from: number, to: number): WindowNode<T> {
    if (to - from === 1) {
      const leaf = { ...sorted[from]! }
      return { leaf, earliest: leaf.start, latest: leaf.start, longest: leaf.lifetime }
    }
    const middle = from + Math.floor((to - from) / 2)
    const left = build(from, middle)
    const right = build(middle, to)
    return {
      left,
      right,
      earliest: left.earliest,
      latest: right.latest,
      longest: Math.max(left.longest, right.longest)
    }
  }
  const root = sorted.length ? build(0, sorted.length) : undefined
  return {
    peak,
    forEachAt(seconds: number, visit: (value: T, age: number) => void) {
      if (!Number.isFinite(seconds)) throw new Error('E_ENVIRONMENT_EFFECT_WINDOW: invalid sample time')
      function read(node: WindowNode<T>): void {
        // This is a conservative prune: use the same age comparison as
        // the consumer instead of summing start + lifetime at a boundary.
        if (seconds < node.earliest || seconds - node.latest >= node.longest) return
        if ('leaf' in node) {
          const age = seconds - node.leaf.start
          if (ageWithinLifetime(age, node.leaf.lifetime)) visit(node.leaf.value, age)
        } else {
          read(node.left)
          read(node.right)
        }
      }
      if (root) read(root)
    }
  }
}
