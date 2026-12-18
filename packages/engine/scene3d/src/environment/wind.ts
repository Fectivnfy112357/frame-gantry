import { rngStream } from '@framegantry/det'
import type { Vec3 } from '@framegantry/schema'

/** A finite wind source, not ambient scene state. Angles use radians; transport uses meters per second. */
export function createWindField(input: {
  id: string
  seed: number
  min: Readonly<Vec3>
  max: Readonly<Vec3>
  velocity: Readonly<Vec3>
  wavelength: number
  periodSeconds: number
  bendPerSpeed: number
}) {
  const min = [...input.min] as Vec3
  const max = [...input.max] as Vec3
  const velocity = [...input.velocity] as Vec3
  const { wavelength, periodSeconds, bendPerSpeed } = input
  if (
    !input.id ||
    ![...min, ...max, ...velocity, wavelength, periodSeconds, bendPerSpeed].every(Number.isFinite) ||
    velocity.length !== 3 ||
    min.length !== 3 ||
    max.length !== 3 ||
    min.some((bound, axis) => !(bound < max[axis]!)) ||
    wavelength <= 0 ||
    periodSeconds <= 0 ||
    bendPerSpeed < 0
  )
    throw new Error('E_WIND_FIELD: invalid finite bounds or authored scales')
  const speed = Math.hypot(...velocity)
  if (!Number.isFinite(speed)) throw new Error('E_WIND_FIELD: velocity magnitude overflow')
  const direction: Vec3 = speed === 0 ? [0, 0, 0] : [velocity[0] / speed, velocity[1] / speed, velocity[2] / speed]
  const offset = rngStream(input.seed, JSON.stringify(['wind', input.id])).at(0)
  function read(world: Readonly<Vec3>, seconds: number) {
    if (world.length !== 3 || !world.every(Number.isFinite) || !Number.isFinite(seconds))
      throw new Error('E_WIND_SAMPLE: invalid position or source seconds')
    if (world.some((coordinate, axis) => coordinate < min[axis]! || coordinate >= max[axis]!))
      return { strength: 0, phase: 0, inside: false }
    // Finite spatial field and source-time variation; no frame counter, state or
    // replacement of the consuming geometry's world anchor.
    const drift =
      (world[0] - min[0]) / wavelength +
      (world[1] - min[1]) / wavelength +
      (world[2] - min[2]) / wavelength +
      seconds / periodSeconds
    if (!Number.isFinite(drift)) throw new Error('E_WIND_SAMPLE: unrepresentable phase')
    const phase = (drift - Math.floor(drift) + offset) % 1
    return { strength: speed * ((1 + Math.sin(2 * Math.PI * phase)) / 2), phase, inside: true }
  }
  return {
    /** Fixed-point exposure: integrate the local wind over time, not a moving fluid trajectory. */
    exposureAt(world: Readonly<Vec3>, fromSeconds: number, toSeconds: number): Vec3 {
      const from = read(world, fromSeconds)
      read(world, toSeconds)
      const duration = toSeconds - fromSeconds
      if (!Number.isFinite(duration) || duration < 0) throw new Error('E_WIND_SAMPLE: invalid exposure window')
      if (!from.inside || duration === 0 || speed === 0) return [0, 0, 0]
      // Average the analytic sinusoid over the requested interval. Subtracting
      // two cosines of almost identical endpoint phases loses the gust entirely
      // when the sample interval is very short relative to the authored period.
      const cycles = duration / periodSeconds
      const halfAngle = Math.PI * cycles
      let mean = 0.5
      if (Number.isFinite(halfAngle)) {
        const remainder = cycles % 2
        const square = halfAngle * halfAngle
        const small = halfAngle < 0.001
        const sincLoss = small ? square * (1 / 6 - square / 120) : undefined
        const sinc = sincLoss === undefined ? Math.sin(Math.PI * remainder) / halfAngle : 1 - sincLoss
        // The trough-relative square avoids subtracting nearly equal terms at a trough.
        const midpoint = (from.phase + remainder / 2) % 1
        const localMean = Math.sin(Math.PI * (midpoint + 0.25)) ** 2
        mean = (sincLoss ?? 1 - sinc) / 2 + sinc * localMean
      }
      const scale = speed * (duration * mean)
      if (!Number.isFinite(scale)) throw new Error('E_WIND_SAMPLE: unrepresentable exposure')
      return [direction[0] * scale, direction[1] * scale, direction[2] * scale]
    },
    sampleAt(world: Readonly<Vec3>, seconds: number): Vec3 {
      const { strength } = read(world, seconds)
      return strength === 0 ? [0, 0, 0] : [direction[0] * strength, direction[1] * strength, direction[2] * strength]
    },
    strengthAt: (world: Readonly<Vec3>, seconds: number) => read(world, seconds).strength,
    bendAt(world: Readonly<Vec3>, seconds: number) {
      const { strength, phase } = read(world, seconds)
      const angle = strength * bendPerSpeed
      if (!Number.isFinite(angle)) throw new Error('E_WIND_SAMPLE: unrepresentable bend')
      return { direction: strength === 0 ? ([0, 0, 0] as const) : ([...direction] as Vec3), angle, phase }
    }
  }
}
