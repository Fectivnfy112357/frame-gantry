import type { Vec3 } from '@framegantry/schema'
import { attachedRigidFrame, type RigidFrame } from '../character/rigid-attachment.ts'

export type RigidReader = (seconds: number, side: 'left' | 'right') => RigidFrame

/** The motion owner composes a declared root offset with an already adopted support.
 * Rotation and both world derivatives come from one rigid composition, never display-state differences. */
export function carriedRootInFrame(T: typeof import('three'), support: RigidFrame, offset: Vec3): RigidFrame {
  return attachedRigidFrame(T, support, {
    position: offset,
    quaternion: [0, 0, 0, 1],
    velocity: [0, 0, 0],
    angularVelocity: [0, 0, 0]
  })
}

/** Bind the fixed offset once for consumers that do not already own the sampled support result. */
export function prepareCarriedMotion(T: typeof import('three'), supportAt: RigidReader, offset: Vec3): RigidReader {
  if (typeof supportAt !== 'function' || offset.length !== 3 || !offset.every(Number.isFinite))
    throw Error('E_CARRIED_MOTION: invalid support owner or local offset')
  const local: Vec3 = [...offset]
  return (seconds, side) => {
    if (!Number.isFinite(seconds) || (side !== 'left' && side !== 'right'))
      throw Error('E_CARRIED_MOTION: invalid source sample')
    return carriedRootInFrame(T, supportAt(seconds, side), local)
  }
}
