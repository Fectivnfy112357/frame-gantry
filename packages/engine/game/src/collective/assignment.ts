import { stableById, validatePoint, type Located } from './distribution.ts'

export type Assignment = Readonly<{ individualId: string; targetId: string }>

export function assignTargets(
  individuals: readonly Located[],
  targets: readonly Located[],
  mode: 'ordered' | 'nearest',
  occupancy: 'unique' | 'shared'
): readonly Assignment[] {
  if (mode !== 'ordered' && mode !== 'nearest') throw Error('E_COLLECTIVE_ASSIGNMENT: invalid assignment mode')
  if (occupancy !== 'unique' && occupancy !== 'shared') throw Error('E_COLLECTIVE_ASSIGNMENT: invalid occupancy')
  const orderedIndividuals = stableById(individuals)
  const orderedTargets = stableById(targets)
  for (const item of [...orderedIndividuals, ...orderedTargets]) validatePoint(item.position)
  if (occupancy === 'unique' && orderedIndividuals.length !== orderedTargets.length)
    throw Error('E_COLLECTIVE_ASSIGNMENT: a one-to-one assignment requires equal counts')
  if (orderedIndividuals.length && !orderedTargets.length) throw Error('E_COLLECTIVE_ASSIGNMENT: missing targets')
  const occupied = new Set<string>()
  return orderedIndividuals.map((individual, i) => {
    let target = orderedTargets[i % orderedTargets.length]!
    if (mode === 'nearest') {
      let distance = Infinity
      for (const candidate of orderedTargets) {
        if (occupied.has(candidate.id)) continue
        const d = Math.hypot(
          individual.position[0] - candidate.position[0],
          individual.position[1] - candidate.position[1],
          individual.position[2] - candidate.position[2]
        )
        if (!Number.isFinite(d)) throw Error('E_COLLECTIVE_ASSIGNMENT: unrepresentable distance')
        if (d < distance) {
          target = candidate
          distance = d
        }
      }
    }
    if (occupancy === 'unique') occupied.add(target.id)
    return Object.freeze({ individualId: individual.id, targetId: target.id })
  })
}
