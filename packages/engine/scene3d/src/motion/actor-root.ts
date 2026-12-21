import type { RootSample, Vec3 } from '@framegantry/schema'
import { prepareConstantAcceleration, rootSampleAt } from './trajectory.ts'
import { continuousPathHeading, cubicDifferences, cubicTangent } from './path-heading.ts'

type Three = typeof import('three')
type ActorPlacement = Pick<RootSample, 'position' | 'quaternion'>
type RootTarget = Pick<InstanceType<Three['Object3D']>, 'position' | 'quaternion'>
export type ActorRootReader = (seconds: number) => RootSample

/** The mount transfers an already solved trajectory into the display root; the local pose cannot substitute one. */
export function adoptActorRoot(target: RootTarget, root: ActorPlacement) {
  target.position.set(...root.position)
  target.quaternion.set(...root.quaternion)
}

function yawRotation(T: Three, yaw: number): RootSample['quaternion'] {
  return new T.Quaternion().setFromAxisAngle(new T.Vector3(0, 1, 0), yaw).toArray()
}

export function prepareLinearActorRoot(
  T: Three,
  id: string,
  from: Vec3,
  to: Vec3,
  yaw: number,
  fromSeconds: number,
  toSeconds: number
): ActorRootReader {
  const span = toSeconds - fromSeconds
  const trajectory = prepareConstantAcceleration(
    { position: from, velocity: from.map((n, i) => (to[i]! - n) / span) as Vec3 },
    [0, 0, 0]
  )
  const rotation = yawRotation(T, yaw)
  return (seconds) => rootSampleAt(id, seconds, (t) => trajectory.at(t - fromSeconds), rotation)
}

/** Differentiate the actual cubic and the same piecewise-linear arc map used by Three.
 * A normalized tangent multiplied by speed is not the derivative of that map on curved paths. */
function curveVelocity(curve: InstanceType<Three['CatmullRomCurve3']>, speed: number) {
  const distances = curve.getLengths()
  const divisions = distances.length - 1
  const segments = curve.points.length - 1
  const differences = cubicDifferences(curve)
  return (t: number): Vec3 => {
    const bin = Math.min(Math.floor(t * divisions), divisions - 1)
    const distance = distances[bin + 1]! - distances[bin]!
    // One-sided convention at the instantaneous arc-map advance over a repeated sample.
    if (distance <= 0) return [0, 0, 0]
    const segment = Math.min(Math.floor(t * segments), segments - 1)
    return cubicTangent(differences[segment]!, t * segments - segment)
      .toArray()
      .map((value: number) => (value / distance) * (segments / divisions) * speed) as Vec3
  }
}

/** Arc-length motion for an existing locally placed crowd path. Post-roll holds the end point and heading. */
export function prepareCrowdRoot(
  T: Three,
  id: string,
  position: Vec3,
  facing: number,
  speed: number,
  path: readonly Vec3[] | undefined
) {
  const origin = new T.Vector3(...position)
  const curve = path && new T.CatmullRomCurve3(path.map((p) => new T.Vector3(...p)))
  const length = curve?.getLength()
  if (curve && !(length && length > 0 && Number.isFinite(length))) throw new Error('E_ACTOR_PATH')
  // A valid finite speed can take longer than the representable timeline.
  const duration = length === undefined ? undefined : length / speed
  const initialRotation = yawRotation(T, facing)
  let velocityAt: ReturnType<typeof curveVelocity> | undefined
  // With exactly two distinct controls Three extrapolates equal end
  // tangents: the cubic and its arc map reduce to the same straight line.
  const chord = curve?.points.length === 2 ? curve.points[1]!.clone().sub(curve.points[0]!) : undefined
  const chordLength = chord ? Math.hypot(chord.x, chord.y, chord.z) : NaN
  function pathAt(seconds: number) {
    if (!curve || duration === undefined)
      return { poseSeconds: seconds, position: origin.toArray() as Vec3, parameter: 0, u: 0 }
    const poseSeconds = Math.max(0, Math.min(seconds, duration))
    const u = Math.min(1, (poseSeconds * speed) / length!)
    const parameter = curve.getUtoTmapping(u)
    return { poseSeconds, position: curve.getPoint(parameter).add(origin).toArray() as Vec3, parameter, u }
  }
  function at(seconds: number): { poseSeconds: number; placement: ActorPlacement; parameter: number } {
    const { poseSeconds, position, parameter, u } = pathAt(seconds)
    const tangent = curve?.getTangentAt(u)
    const quaternion = tangent
      ? yawRotation(T, Math.atan2(tangent.x, tangent.z))
      : ([...initialRotation] as RootSample['quaternion'])
    return { poseSeconds, placement: { position, quaternion }, parameter }
  }

  return {
    placementAt(seconds: number) {
      return at(seconds)
    },
    /** A drawing path remains valid at derivative cusps, but its receipt must not invent a rate. */
    localMotionAt(seconds: number, parameter: number) {
      if (!curve || duration === undefined) return { finished: false, velocity: null }
      if (seconds < 0 || seconds > duration) return { finished: seconds > duration, velocity: [0, 0, 0] as Vec3 }
      if (seconds === 0 || seconds === duration) return { finished: seconds === duration, velocity: null }
      if (chord && Number.isFinite(chordLength) && chordLength > 0 && (chord.x !== 0 || chord.z !== 0)) {
        const velocity = chord.toArray().map((v: number) => (v / chordLength) * speed) as Vec3
        if (velocity.every(Number.isFinite)) return { finished: false, velocity, headingFixed: true }
      }
      const divisions = curve.getLengths().length - 1
      const bin = parameter * divisions
      const span = parameter * (curve.points.length - 1)
      const atKnot = (n: number) => Math.abs(n - Math.round(n)) <= Number.EPSILON * Math.max(1, Math.abs(n))
      const distances = curve.getLengths()
      if (atKnot(bin) || atKnot(span) || !(distances[Math.floor(bin) + 1]! > distances[Math.floor(bin)]!))
        return { finished: false, velocity: null }
      const velocity = (velocityAt ??= curveVelocity(curve, speed))(parameter)
      return { finished: false, velocity: velocity.every(Number.isFinite) ? velocity : null }
    },
    prepareContinuousHeading() {
      if (!curve) throw Error('E_CHARACTER_RISE_WALK_HEADING: ' + id + ' / path required')
      const heading = continuousPathHeading(curve, id)
      return (seconds: number) => {
        const { poseSeconds, position, parameter } = pathAt(seconds)
        return { poseSeconds, position, parameter, yaw: heading(parameter) }
      }
    },
    rootAt(seconds: number) {
      const { placement, parameter } = at(seconds)
      // Drawing needs a finite placement, not its derivative. A physical
      // RootSample asks explicitly and still rejects an unrepresentable speed.
      return rootSampleAt(
        id,
        seconds,
        () => ({
          position: placement.position,
          velocity:
            curve && duration !== undefined && seconds >= 0 && seconds < duration
              ? (velocityAt ??= curveVelocity(curve, speed))(parameter)
              : [0, 0, 0]
        }),
        placement.quaternion
      )
    }
  }
}

/** Hold at the path entrance until walk-in; derive all displacement and heading from one motion solve. */
export function prepareRisingCrowdRoot(
  T: Three,
  id: string,
  position: Vec3,
  facing: number,
  speed: number,
  path: readonly Vec3[],
  [from, to]: readonly [number, number]
) {
  const pathMotion = prepareCrowdRoot(T, id, position, facing, speed, path)
  const motion = pathMotion.prepareContinuousHeading()
  const initial = motion(0).yaw
  const q = yawRotation(T, facing)
  const restYaw = Math.atan2(2 * q[1] * q[3], 1 - 2 * q[1] * q[1])
  // Choose the starting arc once. In particular, later path samples must
  // never switch which way an actor is turning through a half-revolution.
  const initialDelta = Math.atan2(Math.sin(initial - restYaw), Math.cos(initial - restYaw))
  function sampleAt(seconds: number) {
    const sample = motion(Math.max(0, seconds - from))
    const t = Math.min(1, Math.max(0, (seconds - from) / (to - from)))
    const blend = t * t * (3 - 2 * t)
    const yaw = restYaw + (initialDelta + (sample.yaw - initial)) * blend
    return {
      poseSeconds: sample.poseSeconds,
      parameter: sample.parameter,
      placement: { position: sample.position, quaternion: yawRotation(T, yaw) }
    }
  }
  return {
    sampleAt,
    localMotionAt: (seconds: number, parameter: number) => pathMotion.localMotionAt(seconds - from, parameter)
  }
}
