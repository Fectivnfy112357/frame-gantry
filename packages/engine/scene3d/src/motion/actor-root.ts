import type { RootSample, Vec3 } from '@framegantry/schema'
import { prepareConstantAcceleration, rootSampleAt } from './trajectory.ts'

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
  const differences = Array.from({ length: segments }, (_, segment) => {
    const points = [0, 1, 2, 3].map((point) => curve.getPoint((segment + point / 3) / segments))
    const [a, b, c] = points.slice(1).map((point, index) => point.clone().sub(points[index]!))
    const d1 = a!
    const d2 = b!.sub(a!)
    const d3 = c!.sub(a!).addScaledVector(d2, -2)
    return [d1, d2, d3] as const
  })
  return (t: number): Vec3 => {
    const bin = Math.min(Math.floor(t * divisions), divisions - 1)
    const distance = distances[bin + 1]! - distances[bin]!
    // One-sided convention at the instantaneous arc-map advance over a repeated sample.
    if (distance <= 0) return [0, 0, 0]
    const segment = Math.min(Math.floor(t * segments), segments - 1)
    const u = 3 * (t * segments - segment)
    const [a, b, c] = differences[segment]!
    return a
      .clone()
      .multiplyScalar(3)
      .addScaledVector(b, 3 * (u - 0.5))
      .addScaledVector(c, (3 * u * u - 6 * u + 2) / 2)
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
  function at(seconds: number): { poseSeconds: number; placement: ActorPlacement; parameter: number } {
    if (!curve || duration === undefined)
      return {
        poseSeconds: seconds,
        placement: { position: origin.toArray(), quaternion: [...initialRotation] },
        parameter: 0
      }
    const poseSeconds = Math.max(0, Math.min(seconds, duration))
    // Keep the established arc-length map (including its endpoint heading).
    const u = Math.min(1, (poseSeconds * speed) / length!)
    const tangent = curve.getTangentAt(u)
    const parameter = curve.getUtoTmapping(u)
    const position = curve.getPoint(parameter).add(origin).toArray() as Vec3
    const quaternion = yawRotation(T, Math.atan2(tangent.x, tangent.z))
    return { poseSeconds, placement: { position, quaternion }, parameter }
  }
  return {
    placementAt(seconds: number) {
      const { poseSeconds, placement } = at(seconds)
      return { poseSeconds, placement }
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
  const motion = prepareCrowdRoot(T, id, position, facing, speed, path)
  const restHeading = new T.Quaternion(...yawRotation(T, facing))
  return (seconds: number) => {
    const sample = motion.placementAt(Math.max(0, seconds - from))
    if (seconds >= to) return sample
    const t = Math.max(0, (seconds - from) / (to - from))
    const blend = t * t * (3 - 2 * t)
    const quaternion = restHeading
      .clone()
      .slerp(new T.Quaternion(...sample.placement.quaternion), blend)
      .toArray()
    return { ...sample, placement: { ...sample.placement, quaternion } }
  }
}
