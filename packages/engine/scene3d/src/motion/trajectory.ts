import { binary64Units, createDomainClock, roundBinary64Ratio, type DomainClock } from '@framegantry/det'
import type { RootSample, Vec3 } from '@framegantry/schema'

type Initial = Readonly<{ position: Vec3; velocity: Vec3 }>
type Sample = { position: Vec3; velocity: Vec3 }
export interface TrajectoryQuery {
  at(seconds: number): Sample
  readonly validRange: Readonly<{ startSeconds: number; endSeconds: number }>
}

// binary64Units reports integer multiples of 2^-1074.
const unitShift = 1074n
const axes = [0, 1, 2] as const
const finiteVector = (vec: unknown): vec is Vec3 =>
  Array.isArray(vec) && vec.length === 3 && axes.every((axis) => Number.isFinite(vec[axis]))

/** One constant-acceleration model for visible poses and monotone search intervals. */
export function prepareConstantAcceleration(initial: Initial, acceleration: Vec3) {
  if (![initial?.position, initial?.velocity, acceleration].every(finiteVector))
    throw Error('E_TRAJECTORY_INPUT: expected finite position, velocity and acceleration')
  const position: Vec3 = [...initial.position]
  const velocity: Vec3 = [...initial.velocity]
  const force: Vec3 = [...acceleration]
  return {
    at(elapsed: number): Sample {
      if (!Number.isFinite(elapsed) || elapsed < 0) throw Error('E_TRAJECTORY_TIME: invalid elapsed seconds')
      if (elapsed === 0) return { position: [...position], velocity: [...velocity] }
      const p: Vec3 = [...position]
      const v: Vec3 = [...velocity]
      for (const axis of axes) {
        p[axis] += elapsed * (velocity[axis] + (elapsed / 2) * force[axis])
        v[axis] += elapsed * force[axis]
        if (!Number.isFinite(p[axis]) || !Number.isFinite(v[axis])) {
          // Same polynomial in exact binary64 units. An intermediate overflow
          // is not a contract violation if the final rounded state is finite.
          const t = binary64Units(elapsed)
          const u = binary64Units(velocity[axis])
          const g = binary64Units(force[axis])
          if (!Number.isFinite(p[axis])) {
            const x = binary64Units(position[axis])
            p[axis] = roundBinary64Ratio(
              (x << (2n * unitShift + 1n)) + ((t * u) << (unitShift + 1n)) + t * t * g,
              1n << (3n * unitShift + 1n)
            )
          }
          if (!Number.isFinite(v[axis])) v[axis] = roundBinary64Ratio((u << unitShift) + t * g, 1n << (2n * unitShift))
        }
      }
      if (![p, v].every(finiteVector)) throw Error('E_TRAJECTORY_INPUT: unrepresentable sample')
      return { position: p, velocity: v }
    },
    turningSeconds(axis: (typeof axes)[number]): number | undefined {
      if (force[axis] === 0) return undefined
      const t = -velocity[axis] / force[axis]
      return Number.isFinite(t) && t >= 0 ? t : undefined
    }
  }
}

/** Initial state is at the start of the instance; queries use the project's source seconds. */
export function ballistic(input: { initial: Initial; acceleration: Vec3; clock: DomainClock }): TrajectoryQuery {
  if (!input.clock) throw Error('E_TRAJECTORY_CLOCK: clock is required')
  const { fps, instanceStartFrame, validFrames } = createDomainClock(input.clock)
  const startSeconds = instanceStartFrame / fps
  const endSeconds = (instanceStartFrame + validFrames) / fps
  if (!(Number.isFinite(endSeconds) && endSeconds > startSeconds))
    throw Error('E_TRAJECTORY_CLOCK: unrepresentable instance range')
  const validRange = Object.freeze({ startSeconds, endSeconds })
  const motion = prepareConstantAcceleration(input.initial, input.acceleration)
  return {
    validRange,
    at(seconds) {
      if (!Number.isFinite(seconds) || seconds < startSeconds || seconds >= endSeconds)
        throw Error('E_TRAJECTORY_TIME: outside instance range')
      return motion.at(seconds - startSeconds)
    }
  }
}

/** 运动域按同一秒从轨迹与朝向生产根结果；不读取人物姿态。 */
export function rootSampleAt(
  objectId: string,
  seconds: number,
  trajectoryAt: (seconds: number) => { position: Vec3; velocity: Vec3 },
  quaternion: [number, number, number, number]
): RootSample {
  if (
    !objectId ||
    !Number.isFinite(seconds) ||
    !Array.isArray(quaternion) ||
    quaternion.length !== 4 ||
    !quaternion.every(Number.isFinite)
  )
    throw new Error('E_ROOT_INPUT')
  const length = Math.hypot(...quaternion)
  if (!Number.isFinite(length) || length === 0) throw new Error('E_ROOT_INPUT')
  const sample = trajectoryAt(seconds)
  if (
    !sample ||
    !Array.isArray(sample.position) ||
    sample.position.length !== 3 ||
    !sample.position.every(Number.isFinite) ||
    !Array.isArray(sample.velocity) ||
    sample.velocity.length !== 3 ||
    !sample.velocity.every(Number.isFinite)
  )
    throw new Error('E_ROOT_TRAJECTORY')
  return {
    objectId,
    seconds,
    position: [...sample.position],
    quaternion: quaternion.map((value) => value / length) as [number, number, number, number],
    worldVelocity: [...sample.velocity]
  }
}
