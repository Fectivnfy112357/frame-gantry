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
