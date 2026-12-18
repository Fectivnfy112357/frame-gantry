import { mapPoint, validatePoint, type Point } from './distribution.ts'

/** Hermite path with declared entry velocity and zero velocity on arrival. */
export function hermite(origin: Point, entry: Point, target: Point, from: number, to: number) {
  for (const point of [origin, entry, target]) validatePoint(point)
  const dt = to - from
  if (!Number.isFinite(from) || !Number.isFinite(dt) || dt <= 0) throw Error('E_COLLECTIVE_TIME: invalid path window')
  const start: Point = [...origin]
  const initialVelocity: Point = [...entry]
  const end: Point = [...target]
  return (seconds: number): { position: Point; velocity: Point } => {
    if (!Number.isFinite(seconds) || seconds < from) throw Error('E_COLLECTIVE_TIME: outside path')
    if (seconds === from) return { position: [...start], velocity: [...initialVelocity] }
    if (seconds >= to) return { position: [...end], velocity: [0, 0, 0] }
    const u = (seconds - from) / dt
    const u2 = u * u
    const u3 = u2 * u
    const position = mapPoint(
      (axis) =>
        start[axis] + (3 * u2 - 2 * u3) * (end[axis] - start[axis]) + dt * (u3 - 2 * u2 + u) * initialVelocity[axis]
    )
    const velocity = mapPoint(
      (axis) => ((6 * u - 6 * u2) / dt) * (end[axis] - start[axis]) + (3 * u2 - 4 * u + 1) * initialVelocity[axis]
    )
    validatePoint(position)
    validatePoint(velocity)
    return { position, velocity }
  }
}
