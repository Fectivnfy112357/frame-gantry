import type { Quat, ReleaseState, Vec3 } from '@framegantry/schema'
import type { RigidFrame } from '../character/rigid-attachment.ts'

/** Closed flight segment with world angular velocity and no external torque. */
export function prepareReleasedFlight(T: typeof import('three'), release: ReleaseState, acceleration: Vec3) {
  const { seconds: start } = release
  const position: Vec3 = [...release.position]
  const velocity: Vec3 = [...release.linearVelocity]
  const angular: Vec3 = [...release.angularVelocity]
  const orientation: Quat = [...release.quaternion]
  const gravity: Vec3 = [...acceleration]
  const spin = Math.hypot(...angular)
  if (gravity.length !== 3 || !gravity.every(Number.isFinite) || !Number.isFinite(spin))
    throw Error('E_PROP_FLIGHT: invalid acceleration or spin')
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
    const p = position.map((v, i) => v + t * (velocity[i]! + (t / 2) * gravity[i]!)) as Vec3
    const speed = velocity.map((v, i) => v + t * gravity[i]!) as Vec3
    const angle = spin * t
    if (![...p, ...speed, angle].every(Number.isFinite)) throw Error('E_PROP_FLIGHT: unrepresentable trajectory')
    const q = axis
      ? new T.Quaternion()
          .setFromAxisAngle(axis, angle)
          .multiply(new T.Quaternion(...orientation))
          .toArray()
      : ([...orientation] as Quat)
    return { position: p, quaternion: q, worldVelocity: speed, worldAngularVelocity: [...angular] }
  }
}
