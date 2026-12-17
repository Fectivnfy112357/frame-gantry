import { proximalHingeCos } from '@framegantry/det'

/** Solve a local planar hinge in the phase's chosen bend direction. */
export function hingePose(first: number, second: number, forward: number, down: number) {
  if (![first, second, forward, down].every(Number.isFinite) || first <= 0 || second <= 0)
    throw new Error('E_POSE_HINGE: invalid link lengths or target')
  const raw = Math.hypot(forward, down)
  const maximum = first + second
  if (!Number.isFinite(raw) || !Number.isFinite(maximum)) throw new Error('E_POSE_HINGE: unrepresentable span')
  const minimum = Math.abs(first - second)
  const separation = Math.max(minimum, Math.min(maximum, raw))
  const bearing = -Math.atan2(forward, down)
  const proximal = Math.acos(Math.max(-1, Math.min(1, proximalHingeCos(first, second, separation))))
  const distal = Math.acos(Math.max(-1, Math.min(1, proximalHingeCos(second, first, separation))))
  return { first: bearing - proximal, second: proximal + distal, residual: Math.abs(separation - raw) }
}
