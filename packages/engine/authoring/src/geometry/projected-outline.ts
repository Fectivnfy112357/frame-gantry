type Point = [number, number]
type Key = readonly unknown[]

// Only screen-space coordinates are retained. The caller still resolves current
// bindings, material, clipping and the whole-illustration fit.
export function projectedOutlineCache(budget = 8192) {
  const entries = new Map<string, { input: Point[]; points: Point[]; cost: number }>()
  let retained = 0
  const copy = (points: Point[]): Point[] => points.map(([x, y]) => [x, y])
  return (surface: Key, placement: Key, outline: Point[], compute: () => Point[]): Point[] => {
    if (outline.length > budget) return compute()
    // Placement is a coarse lookup. Always compare the original vertices
    // before reusing it, including signed zero.
    const key = JSON.stringify([surface, placement, outline.length], (_key, value: unknown) => {
      if (typeof value !== 'number') return value
      return Object.is(value, -0) ? '-0' : Number.isFinite(value) ? value : String(value)
    })
    const found = entries.get(key)
    if (found && found.input.every(([x, y], i) => Object.is(x, outline[i]![0]) && Object.is(y, outline[i]![1]))) {
      entries.delete(key)
      entries.set(key, found)
      return copy(found.points)
    }
    if (found) {
      entries.delete(key)
      retained -= found.cost
    }
    const points = compute()
    // Retain both the input and result within the vertex budget.
    const cost = outline.length + points.length + 64
    if (cost <= budget) {
      while (retained + cost > budget) {
        const oldest = entries.keys().next().value!
        retained -= entries.get(oldest)!.cost
        entries.delete(oldest)
      }
      entries.set(key, { input: copy(outline), points: copy(points), cost })
      retained += cost
    }
    return points
  }
}
