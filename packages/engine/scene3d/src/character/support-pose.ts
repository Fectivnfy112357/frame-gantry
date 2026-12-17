import type { PoseSample, Quat, Vec3 } from '@framegantry/schema'
import { solveLocalPose } from './pose.ts'
import { attachedRigidFrame, type RigidFrame } from './rigid-attachment.ts'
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
export function prepareSupportPose(T: typeof import('three'), objectId: string, input: Hinge) {
  const { proximal, first, second, terminal, rootHeight, rootForward } = input
  const atRoot: Vec3 = [-proximal[0] - terminal[0], rootHeight, rootForward]
  // The root motion is carried by the support in this phase. The pose solver
  // owns only the local joints; no frame delta or pose update moves the root.
  const down = atRoot[1] + proximal[1] + terminal[1]
  const forward = -atRoot[2] - proximal[2] - terminal[2]
  const angles = hingePose(first, second, forward, down)
  if (angles.residual !== 0) throw Error('E_SUPPORT_REACH: terminal cannot reach the declared support')
  const x = new T.Vector3(1, 0, 0)
  const rotate = (angle: number): Quat => new T.Quaternion().setFromAxisAngle(x, angle).toArray()
  const zero: Vec3 = [0, 0, 0]
  const identity: Quat = [0, 0, 0, 1]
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
  return (seconds: number, basis: RigidFrame): { root: RigidFrame; pose: PoseSample } => {
    const root = attachedRigidFrame(T, basis, {
      position: atRoot,
      quaternion: identity,
      velocity: zero,
      angularVelocity: zero
    })
    const pose = solveLocalPose(T, { ...root, objectId, seconds }, root.worldAngularVelocity, joints, [
      { id: 'support', joint: 'end', localPosition: terminal, localVelocity: zero }
    ])
    const point = pose.endpoints[0]!.worldPoint
    const scale = Math.max(1, ...point.map(Math.abs), ...basis.position.map(Math.abs))
    if (point.some((v, i) => Math.abs(v - basis.position[i]!) > scale * Number.EPSILON * 32))
      throw Error('E_SUPPORT_REACH: final terminal disagrees with the adopted support')
    return { root, pose }
  }
}
