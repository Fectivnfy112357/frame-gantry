import type { Quat, ReleaseState, Vec3 } from '@framegantry/schema'
import { prepareConstantAcceleration } from './trajectory.ts'
import type { RigidFrame } from '../character/rigid-attachment.ts'

/** Closed flight segment with world angular velocity and no external torque. */
export function prepareReleasedFlight(T: typeof import('three'), release: ReleaseState, acceleration: Vec3) {
  const { seconds: start } = release
  const position: Vec3 = [...release.position]
  const velocity: Vec3 = [...release.linearVelocity]
  const angular: Vec3 = [...release.angularVelocity]
  const orientation: Quat = [...release.quaternion]
  const translation = prepareConstantAcceleration({ position, velocity }, acceleration)
  const spin = Math.hypot(...angular)
  if (!Number.isFinite(spin)) throw Error('E_PROP_FLIGHT: invalid acceleration or spin')
  const axis = spin ? new T.Vector3(...angular.map((v) => v / spin)) : undefined
  return (seconds: number): RigidFrame => {
    const t = seconds - start
    if (!Number.isFinite(t) || t < 0) throw Error('E_PROP_FLIGHT: invalid source time')
    if (t === 0)
      return {
        position: [...position],
        quaternion: [...orientation],
        worldVelocity: [...velocity],
        worldAngularVelocity: [...angular]
      }
    const sample = translation.at(t)
    const angle = spin * t
    if (!Number.isFinite(angle)) throw Error('E_PROP_FLIGHT: unrepresentable trajectory')
    const q = axis
      ? new T.Quaternion()
          .setFromAxisAngle(axis, angle)
          .multiply(new T.Quaternion(...orientation))
          .toArray()
      : ([...orientation] as Quat)
    return {
      position: sample.position,
      quaternion: q,
      worldVelocity: sample.velocity,
      worldAngularVelocity: [...angular]
    }
  }
}
