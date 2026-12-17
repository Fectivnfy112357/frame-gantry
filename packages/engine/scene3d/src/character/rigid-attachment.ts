import type { Quat, ReleaseState, Vec3 } from '@framegantry/schema'

export interface RigidFrame {
  position: Vec3
  quaternion: Quat
  worldVelocity: Vec3
  worldAngularVelocity: Vec3
}

interface LocalAttachment {
  position: Vec3
  quaternion: Quat
  /** Both derivatives are expressed in the supporting frame. */
  velocity: Vec3
  angularVelocity: Vec3
}

/** Velocity of a point displaced from a moving origin. All inputs are in world axes. */
export function rigidPointVelocity(
  originVelocity: Vec3,
  angularVelocity: Vec3,
  offset: Vec3,
  relativeVelocity: Vec3 = [0, 0, 0]
): Vec3 {
  const [x, y, z] = angularVelocity
  const [dx, dy, dz] = offset
  const result: Vec3 = [
    originVelocity[0] + (y * dz - z * dy) + relativeVelocity[0],
    originVelocity[1] + (z * dx - x * dz) + relativeVelocity[1],
    originVelocity[2] + (x * dy - y * dx) + relativeVelocity[2]
  ]
  if (!result.every(Number.isFinite)) throw new Error('E_RIGID_ATTACHMENT: non-finite point velocity')
  return result
}

/** A held asset keeps its origin and offset in support-local space until release. */
export function attachedRigidFrame(T: any, parent: RigidFrame, local: LocalAttachment): RigidFrame {
  const valid = (value: unknown, size: number): value is number[] =>
    Array.isArray(value) && value.length === size && Array.from(value).every(Number.isFinite)
  if (
    ![
      parent.position,
      parent.worldVelocity,
      parent.worldAngularVelocity,
      local.position,
      local.velocity,
      local.angularVelocity
    ].every((value) => valid(value, 3)) ||
    ![parent.quaternion, local.quaternion].every((value) => valid(value, 4))
  )
    throw new Error('E_RIGID_ATTACHMENT: invalid frame')
  const rotation = (values: Quat) => {
    const scale = Math.max(...values.map(Math.abs))
    if (scale === 0) throw new Error('E_RIGID_ATTACHMENT: empty rotation')
    return new T.Quaternion(...values.map((value) => value / scale)).normalize()
  }
  const parentRotation = rotation(parent.quaternion)
  const vector = (v: Vec3) => new T.Vector3(...v).applyQuaternion(parentRotation)
  const offset = vector(local.position)
  const position = offset
    .clone()
    .add(new T.Vector3(...parent.position))
    .toArray() as Vec3
  const quaternion = parentRotation.clone().multiply(rotation(local.quaternion)).toArray() as Quat
  const worldAngularVelocity = vector(local.angularVelocity)
    .add(new T.Vector3(...parent.worldAngularVelocity))
    .toArray() as Vec3
  const worldVelocity = rigidPointVelocity(
    parent.worldVelocity,
    parent.worldAngularVelocity,
    offset.toArray() as Vec3,
    vector(local.velocity).toArray() as Vec3
  )
  if (![...position, ...quaternion, ...worldAngularVelocity].every(Number.isFinite))
    throw new Error('E_RIGID_ATTACHMENT: non-finite world frame')
  return { position, quaternion, worldVelocity, worldAngularVelocity }
}

/** Use the exact boundary pose and the adopted left-hand derivative, never a prior display frame. */
export function releaseFromLeft(
  objectId: string,
  seconds: number,
  at: (seconds: number, side: 'left') => RigidFrame
): ReleaseState {
  if (!objectId || !Number.isFinite(seconds)) throw new Error('E_RIGID_ATTACHMENT: invalid release identity')
  const { position, quaternion, worldVelocity, worldAngularVelocity } = at(seconds, 'left')
  if (
    position.length !== 3 ||
    quaternion.length !== 4 ||
    quaternion.every((component) => component === 0) ||
    worldVelocity.length !== 3 ||
    worldAngularVelocity.length !== 3 ||
    ![...position, ...quaternion, ...worldVelocity, ...worldAngularVelocity].every(Number.isFinite)
  )
    throw new Error('E_RIGID_ATTACHMENT: invalid release frame')
  return {
    objectId,
    seconds,
    position: [...position],
    quaternion: [...quaternion],
    linearVelocity: [...worldVelocity],
    angularVelocity: [...worldAngularVelocity]
  }
}
