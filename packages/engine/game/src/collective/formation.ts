import { stableById, validatePoint, type Located, type Point } from './distribution.ts'
import { assignTargets } from './assignment.ts'
import { hermite } from './sampling.ts'
import { pathBounds, reportClearance } from './clearance.ts'

export type IndividualState = Readonly<Located & { velocity: Point }>

export function prepareFormation(input: {
  initial: readonly IndividualState[]
  targets: readonly Located[]
  startSeconds: number
  /** One explicit deadline per target; shared targets share a deadline. */
  arrivalSeconds: ReadonlyMap<string, number>
  mode: 'ordered' | 'nearest'
  occupancy: 'unique' | 'shared'
  minSeparation?: number
}) {
  if (!Number.isFinite(input.startSeconds)) throw Error('E_COLLECTIVE_TIME: invalid formation start')
  const minimum = input.minSeparation
  if (minimum !== undefined && !(Number.isFinite(minimum) && minimum > 0))
    throw Error('E_COLLECTIVE_CLEARANCE: expected positive finite minimum separation')
  const initial = new Map(stableById(input.initial).map((item) => [item.id, item]))
  const targets = new Map(stableById(input.targets).map((item) => [item.id, item]))
  const assignments = Object.freeze(assignTargets(input.initial, input.targets, input.mode, input.occupancy))
  const paths = assignments.map(({ individualId, targetId }) => {
    const person = initial.get(individualId)!
    const target = targets.get(targetId)!
    const arrival = input.arrivalSeconds.get(targetId)
    if (arrival === undefined)
      throw Error('E_COLLECTIVE_TIME: target arrival was not declared; target ' + JSON.stringify(targetId))
    validatePoint(person.velocity)
    const at = hermite(person.position, person.velocity, target.position, input.startSeconds, arrival)
    return { id: individualId, targetId, arrival, at, person, target: target.position }
  })
  const start = input.startSeconds
  return {
    assignments,
    ...(minimum === undefined
      ? {}
      : {
          clearance: reportClearance(
            paths.map(({ person, target, ...path }) => ({
              ...path,
              target,
              bounds: pathBounds(person.position, person.velocity, target, start, path.arrival)
            })),
            start,
            minimum
          )
        }),
    at(seconds: number): readonly IndividualState[] {
      if (!Number.isFinite(seconds) || seconds < start) throw Error('E_COLLECTIVE_TIME: outside formation')
      return paths.map(({ id, targetId, arrival, at }) => {
        try {
          return { id, ...at(seconds) }
        } catch (error) {
          if (!(error instanceof Error) || !error.message.startsWith('E_COLLECTIVE_')) throw error
          throw Error(error.message + '; formation sample ' + JSON.stringify({ id, targetId, seconds, arrival }), {
            cause: error
          })
        }
      })
    }
  }
}
