import type { Vec3 } from '@framegantry/schema'
import { limitJointAngle } from './constraint-window.ts'

type Limit = Readonly<{ joint: string; yaw: number; pitch: number }>

/**
 * Distribute the direction over explicitly declared local joints; the root
 * and every unlisted joint (including the torso) are never written.
 * Limits are supplied by the actual rig or action, not chosen by the solver.
 */
export function solveGaze(T: typeof import('three'), actor: string, direction: Vec3, limits: readonly Limit[]) {
  function reject(detail: string): never {
    throw new Error('E_CHARACTER_GAZE: ' + actor + ' / ' + detail)
  }
  if (!Array.isArray(direction) || direction.length !== 3 || !direction.every(Number.isFinite))
    return reject('non-finite direction')
  const length = Math.hypot(...direction)
  if (length === 0 || !Number.isFinite(length)) return reject('degenerate direction')
  if (!limits.length || new Set(limits.map(({ joint }) => joint)).size !== limits.length)
    return reject('missing or duplicate gaze limits')
  const directionLeft = new T.Vector3(...direction).divideScalar(length)
  const rotations = new Map<string, { pitch: number; yaw: number }>()
  for (const limit of limits) {
    if (
      !limit.joint ||
      !Number.isFinite(limit.yaw) ||
      limit.yaw < 0 ||
      !Number.isFinite(limit.pitch) ||
      limit.pitch < 0
    )
      return reject('invalid limit for ' + limit.joint)
    const pitch = -Math.atan2(directionLeft.y, Math.hypot(directionLeft.x, directionLeft.z))
    const yaw = Math.atan2(directionLeft.x, directionLeft.z)
    const appliedYaw = limitJointAngle(actor, limit.joint, yaw, [-limit.yaw, limit.yaw]).angle
    const appliedPitch = limitJointAngle(actor, limit.joint, pitch, [-limit.pitch, limit.pitch]).angle
    rotations.set(limit.joint, { yaw: appliedYaw, pitch: appliedPitch })
    // Each child sees the remaining direction in its actual parent frame.
    const rotation = new T.Quaternion().setFromEuler(new T.Euler(appliedPitch, appliedYaw, 0, 'YXZ'))
    directionLeft.applyQuaternion(rotation.invert())
  }
  const unmetAngle = Math.atan2(Math.hypot(directionLeft.x, directionLeft.y), directionLeft.z)
  return { rotations, unmetAngle }
}
