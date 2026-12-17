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
    forEachAt(seconds: number, visit: (value: T, age: number) => void) {
      if (!Number.isFinite(seconds)) throw new Error('E_ENVIRONMENT_EFFECT_WINDOW: invalid sample time')
      function read(node: WindowNode<T>): void {
        // This is a conservative prune: use the same age comparison as
        // the consumer instead of summing start + lifetime at a boundary.
        if (seconds < node.earliest || seconds - node.latest > node.longest) return
        if ('leaf' in node) visit(node.leaf.value, seconds - node.leaf.start)
        else {
          read(node.left)
          read(node.right)
        }
      }
      if (root) read(root)
    }
  }
}
