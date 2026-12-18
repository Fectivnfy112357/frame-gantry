import type { Vec3 } from '@framegantry/schema'
import { attachedRigidFrame, type RigidFrame } from '../character/rigid-attachment.ts'

export type RigidReader = (seconds: number, side: 'left' | 'right') => RigidFrame

/** The motion owner composes a declared root offset with the adopted support at the same source time.
 * Rotation and both world derivatives come from one rigid composition, never display-state differences. */
export function prepareCarriedMotion(T: typeof import('three'), supportAt: RigidReader, offset: Vec3): RigidReader {
  if (typeof supportAt !== 'function' || offset.length !== 3 || !offset.every(Number.isFinite))
    throw Error('E_CARRIED_MOTION: invalid support owner or local offset')
  const local = {
    position: [...offset] as Vec3,
    quaternion: [0, 0, 0, 1] as [number, number, number, number],
    velocity: [0, 0, 0] as Vec3,
    angularVelocity: [0, 0, 0] as Vec3
  }
  return (seconds, side) => {
    if (!Number.isFinite(seconds) || (side !== 'left' && side !== 'right'))
      throw Error('E_CARRIED_MOTION: invalid source sample')
    return attachedRigidFrame(T, supportAt(seconds, side), local)
  }
}
