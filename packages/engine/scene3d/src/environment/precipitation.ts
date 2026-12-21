import type { SurfaceHit, Vec3 } from '@framegantry/schema'
import { rngStream } from '@framegantry/det'
import { createParticleWindow } from './particles.ts'

export type ShelterPose = { readonly x: number; readonly z: number; readonly yaw: number }
export type Rect = { min: readonly [number, number]; max: readonly [number, number] }

export const containsOpenRect = (rect: Rect, x: number, z: number) =>
  x >= rect.min[0] && x < rect.max[0] && z >= rect.min[1] && z < rect.max[1]

/**
 * Prepare the placement of only the authored shelters bound to this rain
 * region. Shadows and drawn shelter outlines sample the same pose at source
 * seconds. Rain coverage does not synthesize contact events or water.
 */
export function preparePrecipitationShelters(
  world: readonly Rect[],
  shelters: readonly Rect[],
  velocities: readonly (readonly [number, number])[] | undefined,
  yaw: readonly (readonly [number, number])[] | undefined,
  sizeX: number,
  sizeZ: number,
  fromSeconds: number,
  toSeconds: number
) {
  const motion = world.map((rect, i) => {
    const [vx, vz] = velocities?.[i] ?? [0, 0]
    const [angle, rate] = yaw?.[i] ?? [0, 0]
    const halfX = (rect.max[0] - rect.min[0]) / 2
    const halfZ = (rect.max[1] - rect.min[1]) / 2
    const local = shelters[i]!
    const centerX = local.min[0] + (local.max[0] - local.min[0]) / 2
    const centerZ = local.min[1] + (local.max[1] - local.min[1]) / 2
    const duration = toSeconds - fromSeconds
    if (
      (angle !== 0 || rate !== 0) &&
      (![halfX, halfZ, centerX, centerZ].every(Number.isFinite) || halfX <= 0 || halfZ <= 0)
    )
      throw new Error('E_COVERAGE_MOTION')
    if (
      (vx !== 0 || vz !== 0 || rate !== 0) &&
      ![
        duration,
        vx * duration,
        vz * duration,
        (vx / sizeX) * duration,
        (vz / sizeZ) * duration,
        angle + rate * duration
      ].every(Number.isFinite)
    )
      throw new Error('E_COVERAGE_MOTION')
    return { vx, vz, angle, rate, halfX, halfZ, centerX, centerZ }
  })
  function posesAt(seconds: number): readonly ShelterPose[] {
    if (!Number.isFinite(seconds)) throw new Error('E_COVERAGE_TIME')
    const elapsed = Math.max(0, Math.min(toSeconds, seconds) - fromSeconds)
    return motion.map(({ vx, vz, angle, rate }) => ({
      x: vx === 0 ? 0 : vx * elapsed,
      z: vz === 0 ? 0 : vz * elapsed,
      yaw: rate === 0 ? angle : angle + rate * elapsed
    }))
  }

  const moving = motion.some(({ vx, vz, rate }) => vx !== 0 || vz !== 0 || rate !== 0)
  function shadowsAt(seconds: number) {
    return posesAt(seconds).map((pose, i) => {
      const rect = shelters[i]!
      const x = pose.x / sizeX,
        z = pose.z / sizeZ
      if (pose.yaw === 0) {
        const translated: Rect = { min: [rect.min[0] + x, rect.min[1] + z], max: [rect.max[0] + x, rect.max[1] + z] }
        return (sx: number, sz: number) => containsOpenRect(translated, sx, sz)
      }
      const { halfX, halfZ, centerX, centerZ } = motion[i]!
      const quarters = pose.yaw / (Math.PI / 2)
      const cardinal = Number.isSafeInteger(quarters) && quarters * (Math.PI / 2) === pose.yaw
      const quadrant = ((quarters % 4) + 4) % 4
      const cosine = cardinal ? [1, 0, -1, 0][quadrant]! : Math.cos(pose.yaw)
      const sine = cardinal ? [0, 1, 0, -1][quadrant]! : Math.sin(pose.yaw)
      return (sx: number, sz: number) => {
        // Undo rotation in meters, not in normalized UV units. X and Z may have different scales.
        const dx = (sx - (centerX + x)) * sizeX
        const dz = (sz - (centerZ + z)) * sizeZ
        const rx = dx * cosine + dz * sine
        const rz = -dx * sine + dz * cosine
        return rx >= -halfX && rx < halfX && rz >= -halfZ && rz < halfZ
      }
    })
  }
  return { moving, posesAt, shadowsAt }
}

/**
 * Fixed shelter/ground read for precipitation geometry. This produces drop
 * positions and coverage candidates, never an adopted motion contact.
 */
export function createPrecipitationEmitter(input: {
  id: string
  seed: number
  origin: Readonly<Vec3>
  size: readonly [number, number]
  yaw: number
  fallSpeed: number
  launchDirection?: Readonly<Vec3>
  startSeconds: number
  stopSeconds: number
  ratePerSecond: number
  lifeSeconds: number
  shelters: readonly string[]
  receivers: readonly string[]
  /** Only for rays whose stationary bindings are verified on every read. */
  reuseStationaryLaunches?: boolean
  wind?: { sampleAt(point: Readonly<Vec3>, seconds: number): Vec3 }
  ray(query: { origin: Vec3; direction: Vec3; maxDistance: number }): readonly SurfaceHit[]
}) {
  const origin = [...input.origin] as Vec3
  const [width, depth] = input.size
  const { yaw, fallSpeed, lifeSeconds, ray, wind } = input
  const directionUnit = input.launchDirection ? [...input.launchDirection] : [0, -1, 0]
  if (directionUnit.length !== 3 || !directionUnit.every(Number.isFinite) || !(directionUnit[1]! < 0))
    throw new Error('E_PRECIPITATION_SOURCE: nozzle must point below the horizon')
  const launchSpeed = Math.hypot(...directionUnit)
  const base: Vec3 = directionUnit.map((component) => (component / launchSpeed) * fallSpeed) as Vec3
  const shelters = new Set(input.shelters)
  const receivers = new Set(input.receivers)
  if (
    !input.id ||
    origin.length !== 3 ||
    ![...origin, width, depth, yaw, fallSpeed].every(Number.isFinite) ||
    width <= 0 ||
    depth <= 0 ||
    fallSpeed <= 0 ||
    !(base[1] < 0) ||
    shelters.size !== input.shelters.length ||
    receivers.size !== input.receivers.length ||
    [...shelters].some((id) => !id || receivers.has(id)) ||
    [...receivers].some((id) => !id)
  )
    throw new Error('E_PRECIPITATION_SOURCE: invalid finite emitter or surface ownership')
  const cos = Math.cos(yaw)
  const sin = Math.sin(yaw)
  const random = rngStream(input.seed, JSON.stringify(['precipitation', input.id]))
  const window = createParticleWindow(input)
  type Landing = Readonly<{
    kind: 'shelter' | 'receiver'
    surfaceId: string
    point: Vec3
    age: number
  }>
  function launch(index: number, seconds: number) {
    // Separate two named index channels to avoid exceeding safe integer via multiplication.
    const x = (random.at(index) - 0.5) * width
    const z = (across.at(index) - 0.5) * depth
    const start: Vec3 = [origin[0] + x * cos + z * sin, origin[1], origin[2] - x * sin + z * cos]
    const ambient = wind?.sampleAt(start, seconds)
    const vx = base[0] + (ambient?.[0] ?? 0)
    const vz = base[2] + (ambient?.[2] ?? 0)
    const speed = Math.hypot(vx, base[1], vz)
    const maxDistance = speed * lifeSeconds
    if (![...start, speed, maxDistance].every(Number.isFinite) || speed <= 0 || maxDistance <= 0)
      throw new Error('E_PRECIPITATION_SAMPLE: nonfinite launch or fall reach')
    const velocity: Vec3 = [vx, base[1], vz]
    const direction: Vec3 = [vx / speed, base[1] / speed, vz / speed]
    const candidates = ray({ origin: start, direction, maxDistance })
    let best: SurfaceHit | undefined
    for (const hit of candidates) {
      const shelter = shelters.has(hit.surfaceId)
      if (!shelter && !receivers.has(hit.surfaceId)) continue
      if (
        !Number.isFinite(hit.distance) ||
        hit.distance < 0 ||
        !hit.worldPoint.every(Number.isFinite) ||
        !hit.worldNormal.every(Number.isFinite)
      )
        throw new Error('E_PRECIPITATION_SAMPLE: invalid bound hit')
      if (hit.distance >= maxDistance) continue
      const [nx, ny, nz] = hit.worldNormal
      if (!shelter && nx * direction[0] + ny * direction[1] + nz * direction[2] >= 0) continue
      // A coincident authored shelter wins over a receiver, irrespective of adapter order.
      if (
        !best ||
        hit.distance < best.distance ||
        (hit.distance === best.distance &&
          (shelter !== shelters.has(best.surfaceId) ? shelter : hit.surfaceId < best.surfaceId))
      )
        best = hit
    }
    const landing: Landing | null = best
      ? {
          kind: shelters.has(best.surfaceId) ? 'shelter' : 'receiver',
          surfaceId: best.surfaceId,
          point: [...best.worldPoint] as Vec3,
          age: best.distance / speed
        }
      : null
    return { start, velocity, landing }
  }
  const across = rngStream(input.seed, JSON.stringify(['precipitation-across', input.id]))
  // Retain only the preceding sample’s birth window, not emission history.
  const reuse = input.reuseStationaryLaunches && !wind
  let previous = new Map<number, ReturnType<typeof launch>>()
  return {
    capacity: window.capacity,
    clearStationaryLaunches() {
      previous.clear()
    },
    sampleAt(seconds: number) {
      const drops: { index: number; point: Vec3; landing: Landing | null }[] = []
      const current = reuse ? new Map<number, ReturnType<typeof launch>>() : undefined
      window.forEachAt(seconds, (index, age, bornSeconds) => {
        const record = current ? (previous.get(index) ?? launch(index, bornSeconds)) : launch(index, bornSeconds)
        current?.set(index, record)
        const { start, velocity, landing } = record
        if (landing && age >= landing.age) return
        const point: Vec3 = [start[0] + velocity[0] * age, start[1] + velocity[1] * age, start[2] + velocity[2] * age]
        if (!point.every(Number.isFinite)) throw new Error('E_PRECIPITATION_SAMPLE: nonfinite drop position')
        drops.push({ index, point, landing: landing ? { ...landing, point: [...landing.point] } : null })
      })
      if (current) previous = current
      return drops
    }
  }
}
