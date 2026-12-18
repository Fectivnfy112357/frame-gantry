import { rngStream } from '@framegantry/det'

export type Point = readonly [number, number, number]
export type Located = Readonly<{ id: string; position: Point }>
export const axes = [0, 1, 2] as const
export const mapPoint = (get: (axis: (typeof axes)[number]) => number): Point => [get(0), get(1), get(2)]

export function validatePoint(position: Point) {
  if (position.length !== 3 || !axes.every((axis) => Number.isFinite(position[axis])))
    throw Error('E_COLLECTIVE_POINT: expected three finite coordinates')
}

export function stableById<T extends { id: string }>(items: readonly T[]): T[] {
  const seen = new Set<string>()
  for (const { id } of items) {
    if (typeof id !== 'string' || !id || seen.has(id)) throw Error('E_COLLECTIVE_ID: expected unique nonempty IDs')
    seen.add(id)
  }
  return [...items].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
}

/** Distribution has no input for draw order, color, particle lifetime or batching. */
export function distribute(
  individuals: readonly { id: string; group: string }[],
  regions: ReadonlyMap<string, Readonly<{ min: Point; max: Point }>>,
  seed: number
): readonly Readonly<Located & { group: string; phase: number }>[] {
  if (!Number.isFinite(seed)) throw Error('E_COLLECTIVE_SEED: expected a finite seed')
  return stableById(individuals).map(({ id, group }) => {
    const region = regions.get(group)
    if (!region) throw Error('E_COLLECTIVE_REGION: missing declared group region')
    validatePoint(region.min)
    validatePoint(region.max)
    if (axes.some((axis) => region.max[axis] < region.min[axis])) throw Error('E_COLLECTIVE_REGION: reversed extent')
    const rng = rngStream(seed, JSON.stringify(['collective', id]))
    const position = mapPoint((axis) => {
      const sample = rng.at(axis)
      return region.min[axis] * (1 - sample) + region.max[axis] * sample
    })
    return { id, group, position, phase: rng.at(3) }
  })
}
