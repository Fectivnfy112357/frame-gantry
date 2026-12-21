import { proximalHingeCos } from '@framegantry/det'

/** Solve a local planar hinge in the phase's chosen bend direction. */
export function hingePose(
  first: number,
  second: number,
  forward: number,
  down: number,
  rates?: Readonly<{ forward: number; down: number }>
): { first: number; second: number; residual: number; rates?: { first: number; second: number } } {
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
  const result = { first: bearing - proximal, second: proximal + distal, residual: Math.abs(separation - raw) }
  if (
    !rates ||
    !raw ||
    Math.abs(raw - maximum) <= Number.EPSILON * maximum ||
    Math.abs(raw - minimum) <= Number.EPSILON * maximum
  )
    return result
  const df = rates.forward,
    dd = rates.down
  const bearingRate = ((forward / raw) * dd - (down / raw) * df) / raw
  if (raw !== separation) return { ...result, rates: { first: bearingRate, second: 0 } }
  const separationRate = (forward / raw) * df + (down / raw) * dd
  const hingeRate = (a: number, b: number, angle: number) => {
    const sine = Math.sin(angle)
    return sine > 0 ? (-((1 - ((a - b) / separation) * ((a + b) / separation)) / (2 * a)) * separationRate) / sine : NaN
  }
  const proximalRate = hingeRate(first, second, proximal)
  const distalRate = hingeRate(second, first, distal)
  const firstRate = bearingRate - proximalRate
  const secondRate = proximalRate + distalRate
  return [firstRate, secondRate].every(Number.isFinite)
    ? { ...result, rates: { first: firstRate, second: secondRate } }
    : result
}
