import { axes, mapPoint, stableById, validatePoint, type Point } from './distribution.ts'
import type { IndividualState } from './formation.ts'
import { sampleField, type Field } from './field.ts'

type StepPolicy = Readonly<{
  stepSeconds: number
  radius: number
  minSeparation: number
  separation: number
  alignment: number
  cohesion: number
  /** Source epoch is the time of tick zero, including when resuming a later checkpoint. */
  acceleration?: Readonly<{ epochSeconds: number; field: Field & { quantity: 'acceleration' } }>
}>
type Checkpoint = Readonly<{ tick: number; individuals: readonly IndividualState[] }>
const key = (x: number, y: number, z: number) => x + '/' + y + '/' + z

/** Fixed-step steering. Each tick reads one immutable input snapshot. */
export function steerOnce(input: readonly IndividualState[], policy: StepPolicy, tick?: number): IndividualState[] {
  if (
    !(
      Number.isFinite(policy.stepSeconds) &&
      policy.stepSeconds > 0 &&
      Number.isFinite(policy.radius) &&
      policy.radius > 0
    ) ||
    ![policy.minSeparation, policy.separation, policy.alignment, policy.cohesion].every(
      (n) => Number.isFinite(n) && n >= 0
    ) ||
    policy.minSeparation > policy.radius
  )
    throw Error('E_COLLECTIVE_STEERING: invalid fixed-step neighborhood policy')
  const { radius, minSeparation, stepSeconds } = policy
  const external = policy.acceleration
  let seconds: number | undefined
  if (external !== undefined) {
    if (external.field?.quantity !== 'acceleration')
      throw Error('E_COLLECTIVE_FIELD_UNIT: steering only adopts acceleration')
    if (typeof tick !== 'number' || !Number.isSafeInteger(tick) || tick < 0 || !Number.isFinite(external.epochSeconds))
      throw Error('E_COLLECTIVE_FIELD_TIME: acceleration needs an explicit source tick and epoch')
    seconds = external.epochSeconds + tick * stepSeconds
    const next = external.epochSeconds + (tick + 1) * stepSeconds
    if (!Number.isFinite(seconds) || !Number.isFinite(next) || !(next > seconds))
      throw Error('E_COLLECTIVE_FIELD_TIME: source step cannot be represented')
  }
  const cells = new Map<string, IndividualState[]>()
  const ordered = stableById(input)
  const cellOf = (p: Point) => {
    const [x, y, z] = mapPoint((i) => Math.floor(p[i] / radius))
    if (![x - 1, x + 1, y - 1, y + 1, z - 1, z + 1].every(Number.isSafeInteger))
      throw Error('E_COLLECTIVE_STEERING: unrepresentable cell')
    return [x, y, z] as const
  }
  for (const item of ordered) {
    validatePoint(item.position)
    validatePoint(item.velocity)
    const cell = key(...cellOf(item.position))
    const row = cells.get(cell)
    if (row) row.push(item)
    else cells.set(cell, [item])
  }
  return ordered.map(({ id, position, velocity }) => {
    const [cx, cy, cz] = cellOf(position)
    const force: [number, number, number] = [0, 0, 0]
    const align: [number, number, number] = [0, 0, 0]
    const center: [number, number, number] = [0, 0, 0]
    let nearby = 0
    for (let x = cx - 1; x <= cx + 1; x++) {
      for (let y = cy - 1; y <= cy + 1; y++) {
        for (let z = cz - 1; z <= cz + 1; z++) {
          for (const other of cells.get(key(x, y, z)) ?? []) {
            if (other.id === id) continue
            const [dx, dy, dz] = mapPoint((axis) => position[axis] - other.position[axis])
            const gap = [dx, dy, dz] as const
            const distance = Math.hypot(...gap)
            if (distance > radius) continue
            nearby++
            for (const axis of axes) {
              align[axis] += other.velocity[axis] - velocity[axis]
              center[axis] -= gap[axis]
              if (distance < minSeparation) {
                const direction = distance === 0 ? (axis === 0 ? (id < other.id ? -1 : 1) : 0) : gap[axis] / distance
                force[axis] += policy.separation * (minSeparation - distance) * direction
              }
            }
          }
        }
      }
    }
    const acceleration: Point = external
      ? sampleField(external.field, Object.freeze([...position] as Point), seconds!).vector
      : [0, 0, 0]
    const next = mapPoint(
      (axis) =>
        velocity[axis] +
        stepSeconds *
          (acceleration[axis] +
            force[axis] +
            (nearby ? (align[axis] * policy.alignment + center[axis] * policy.cohesion) / nearby : 0))
    )
    const point = mapPoint((axis) => position[axis] + stepSeconds * next[axis])
    validatePoint(next)
    validatePoint(point)
    return { id, position: point, velocity: next }
  })
}

export function prepareSteering(
  start: Checkpoint,
  throughTick: number,
  policy: StepPolicy,
  budget: Readonly<{ maxSteps: number; maxStateRows: number }>
) {
  if (
    ![start.tick, throughTick, budget.maxSteps, budget.maxStateRows].every((n) => Number.isSafeInteger(n) && n >= 0) ||
    throughTick < start.tick ||
    throughTick - start.tick > budget.maxSteps ||
    (throughTick - start.tick + 1) * Math.max(1, start.individuals.length) > budget.maxStateRows
  )
    throw Error('E_COLLECTIVE_STEERING_BUDGET: requested state window exceeds declared budget')
  const firstTick = start.tick
  function snapshot(items: readonly IndividualState[]): readonly IndividualState[] {
    return Object.freeze(
      stableById(items).map(({ id, position, velocity }) => {
        validatePoint(position)
        validatePoint(velocity)
        return Object.freeze({
          id,
          position: Object.freeze([...position] as Point),
          velocity: Object.freeze([...velocity] as Point)
        })
      })
    )
  }
  const frames = [snapshot(start.individuals)]
  for (let tick = firstTick; tick < throughTick; tick++) frames.push(snapshot(steerOnce(frames.at(-1)!, policy, tick)))
  return {
    at(tick: number): Checkpoint {
      if (!Number.isSafeInteger(tick) || tick < firstTick || tick > throughTick)
        throw Error('E_COLLECTIVE_STEERING_WINDOW: requested tick was not prepared')
      return { tick, individuals: frames[tick - firstTick]! }
    }
  }
}

/** Diagnose conflict without moving an individual or silently overriding avoidance. */
export function arrivalResidual(individual: IndividualState, target: Point): number {
  validatePoint(individual.position)
  validatePoint(target)
  const residual = Math.hypot(...axes.map((i) => target[i] - individual.position[i]))
  if (!Number.isFinite(residual)) throw Error('E_COLLECTIVE_POINT: unrepresentable residual')
  return residual
}
