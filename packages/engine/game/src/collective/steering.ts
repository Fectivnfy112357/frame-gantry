import { axes, mapPoint, stableById, validatePoint, type Point } from './distribution.ts'
import type { IndividualState } from './formation.ts'
import { sampleDeclaredField, snapshotField, type Field } from './field.ts'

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

function snapshotPolicy(input: StepPolicy): StepPolicy {
  const { stepSeconds, radius, minSeparation, separation, alignment, cohesion, acceleration } = input
  const policy = { stepSeconds, radius, minSeparation, separation, alignment, cohesion }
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
  if (acceleration === undefined) return policy
  const { epochSeconds } = acceleration
  const field = snapshotField(acceleration.field)
  if (field.quantity !== 'acceleration') throw Error('E_COLLECTIVE_FIELD_UNIT: steering only adopts acceleration')
  if (!Number.isFinite(epochSeconds))
    throw Error('E_COLLECTIVE_FIELD_TIME: acceleration needs an explicit source tick and epoch')
  return { ...policy, acceleration: { epochSeconds, field: { ...field, quantity: 'acceleration' } } }
}

const checkpointPolicies = new WeakMap<Checkpoint, StepPolicy>()
const policyKeys = ['stepSeconds', 'radius', 'minSeparation', 'separation', 'alignment', 'cohesion'] as const

function samePolicy(a: StepPolicy, b: StepPolicy): boolean {
  if (!policyKeys.every((k) => Object.is(a[k], b[k]))) return false
  const x = a.acceleration
  const y = b.acceleration
  if (!x || !y) return x === y
  if (
    !Object.is(x.epochSeconds, y.epochSeconds) ||
    x.field.kind !== y.field.kind ||
    x.field.strength !== y.field.strength
  )
    return false
  if ('sample' in x.field) return 'sample' in y.field && x.field.sample === y.field.sample
  if ('sample' in y.field) return false
  const f = x.field
  const g = y.field
  return (
    Object.is(f.radius, g.radius) &&
    axes.every((i) => Object.is(f.center[i], g.center[i]) && Object.is(f.axis[i], g.axis[i]))
  )
}

/** Fixed-step steering. Each tick reads one immutable input snapshot. */
export function steerOnce(input: readonly IndividualState[], policy: StepPolicy, tick?: number): IndividualState[] {
  return steerDeclared(input, snapshotPolicy(policy), tick)
}

function steerDeclared(input: readonly IndividualState[], policy: StepPolicy, tick?: number): IndividualState[] {
  const { radius, minSeparation, stepSeconds } = policy
  const external = policy.acceleration
  let seconds: number | undefined
  if (external !== undefined) {
    if (typeof tick !== 'number' || !Number.isSafeInteger(tick) || tick < 0)
      throw Error('E_COLLECTIVE_FIELD_TIME: acceleration needs an explicit source tick and epoch')
    seconds = external.epochSeconds + tick * stepSeconds
    const next = external.epochSeconds + (tick + 1) * stepSeconds
    if (!Number.isFinite(seconds) || !Number.isFinite(next) || !(next > seconds))
      throw Error('E_COLLECTIVE_FIELD_TIME: source step cannot be represented')
  }
  // An inactive neighbor policy must neither quantize world positions nor
  // evaluate a force channel whose zero multiplier could mask invalid math.
  const separate = policy.separation > 0 && minSeparation > 0
  const alignNeighbors = policy.alignment > 0
  const gather = policy.cohesion > 0
  const cells = separate || alignNeighbors || gather ? new Map<string, IndividualState[]>() : null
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
    if (!cells) continue
    const cell = key(...cellOf(item.position))
    const row = cells.get(cell)
    if (row) row.push(item)
    else cells.set(cell, [item])
  }
  return ordered.map(({ id, position, velocity }) => {
    const force: [number, number, number] = [0, 0, 0]
    const align: [number, number, number] = [0, 0, 0]
    const center: [number, number, number] = [0, 0, 0]
    let nearby = 0
    if (cells) {
      const [cx, cy, cz] = cellOf(position)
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
                if (alignNeighbors) align[axis] += other.velocity[axis] - velocity[axis]
                if (gather) center[axis] -= gap[axis]
                if (separate && distance < minSeparation) {
                  const direction = distance === 0 ? (axis === 0 ? (id < other.id ? -1 : 1) : 0) : gap[axis] / distance
                  force[axis] += policy.separation * (minSeparation - distance) * direction
                }
              }
            }
          }
        }
      }
    }
    const acceleration: Point = external
      ? sampleDeclaredField(external.field, Object.freeze([...position] as Point), seconds!).vector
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
  const declared = snapshotPolicy(policy)
  const prior = checkpointPolicies.get(start)
  // Nonzero checkpoints are local handles, not portable state. Callback references are
  // identity only; callbacks must remain pure functions of their declared inputs.
  if ((start.tick !== 0 || prior) && (!prior || !samePolicy(prior, declared)))
    throw Error('E_COLLECTIVE_STEERING_RESTORE: checkpoint provenance or source policy does not match')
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
  for (let tick = firstTick; tick < throughTick; tick++)
    frames.push(snapshot(steerDeclared(frames.at(-1)!, declared, tick)))
  return {
    at(tick: number): Checkpoint {
      if (!Number.isSafeInteger(tick) || tick < firstTick || tick > throughTick)
        throw Error('E_COLLECTIVE_STEERING_WINDOW: requested tick was not prepared')
      const checkpoint = Object.freeze({ tick, individuals: frames[tick - firstTick]! })
      checkpointPolicies.set(checkpoint, declared)
      return checkpoint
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
