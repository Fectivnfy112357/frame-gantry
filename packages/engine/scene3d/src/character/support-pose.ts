import type { PoseSample, Quat, Vec3 } from '@framegantry/schema'
import { endpointResidual } from './constraint-window.ts'
import { solveLocalPose } from './pose.ts'
import type { RigidFrame } from './rigid-attachment.ts'
import { hingePose } from './hinge-pose.ts'

type Hinge = {
  proximal: Vec3
  first: number
  second: number
  /** Local point on the actual terminal link, with that link aligned to the support. */
  terminal: Vec3
  rootHeight: number
  rootForward: number
}

/** Resolve one explicitly owned, planar two-link support constraint. */
export function prepareSupportConstraint(T: typeof import('three'), objectId: string, input: Hinge) {
  const { proximal, first, second, terminal, rootHeight, rootForward } = input
  const rootOffset: Vec3 = [-proximal[0] - terminal[0], rootHeight, rootForward]
  // The root motion is carried by the support in this phase. The pose solver
  // owns only the local joints; no frame delta or pose update moves the root.
  const down = rootOffset[1] + proximal[1] + terminal[1]
  const forward = -rootOffset[2] - proximal[2] - terminal[2]
  const angles = hingePose(first, second, forward, down)
  const invalid = angles.residual !== 0 || ![angles.first, angles.second].every(Number.isFinite)
  const x = new T.Vector3(1, 0, 0)
  const rotate = (angle: number): Quat => new T.Quaternion().setFromAxisAngle(x, angle).toArray()
  const zero: Vec3 = [0, 0, 0]
  const joints = [
    { id: 'proximal', parent: null, localPosition: proximal, localRotation: rotate(angles.first) },
    { id: 'distal', parent: 'proximal', localPosition: [0, -first, 0] as Vec3, localRotation: rotate(angles.second) },
    {
      id: 'end',
      parent: 'distal',
      localPosition: [0, -second, 0] as Vec3,
      localRotation: rotate(-angles.first - angles.second)
    }
  ].map((joint) => ({ ...joint, localVelocity: zero, angularVelocity: zero }))
  const align = (a: Vec3, b: Vec3) =>
    a.every(
      (value, i) => Math.abs(value - b[i]!) <= Number.EPSILON * 32 * Math.max(1, ...a.map(Math.abs), ...b.map(Math.abs))
    )
  return {
    // The motion domain uses this geometric request to evaluate the root.
    // It is not an output root sample, and is never written by the pose solver.
    rootOffset: [...rootOffset] as Vec3,
    sample(seconds: number, root: RigidFrame, support: RigidFrame): PoseSample {
      if (invalid) {
        const requested = Math.hypot(down, forward)
        const closest = Math.max(Math.abs(first - second), Math.min(first + second, requested))
        const nearest = requested ? new T.Vector3(0, -down / requested, forward / requested) : new T.Vector3(0, -1, 0)
        const actual = nearest
          .multiplyScalar(closest)
          .add(new T.Vector3(...proximal))
          .add(new T.Vector3(...terminal))
          .applyQuaternion(new T.Quaternion(...root.quaternion).normalize())
          .add(new T.Vector3(...root.position))
          .toArray()
        throw Error(
          'E_SUPPORT_REACH: ' +
            objectId +
            ' / terminal cannot reach the declared support ' +
            JSON.stringify({
              space: 'world',
              seconds,
              actualKind: 'nearest-geometric-candidate',
              satisfied: false,
              ...endpointResidual(support.position, actual)
            })
        )
      }
      const pose = solveLocalPose(T, { ...root, objectId, seconds }, root.worldAngularVelocity, joints, [
        { id: 'support', joint: 'end', localPosition: terminal, localVelocity: zero }
      ])
      const foot = pose.endpoints[0]!
      if (!align(foot.worldPoint, support.position) || !align(foot.worldVelocity, support.worldVelocity))
        throw Error(
          'E_SUPPORT_REACH: ' +
            objectId +
            ' / root and support disagree ' +
            JSON.stringify({
              seconds,
              space: 'world',
              actualKind: 'solved-geometric-candidate',
              satisfied: false,
              ...endpointResidual(support.position, foot.worldPoint),
              velocity: endpointResidual(support.worldVelocity, foot.worldVelocity)
            })
        )
      return pose
    }
  }
}
