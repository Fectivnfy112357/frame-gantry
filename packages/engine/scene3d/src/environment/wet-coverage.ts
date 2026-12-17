import type { DomainContact } from '@framegantry/schema'
import { prepareEffectWindow } from './effect-window.ts'
import { coverageDescriptorSchema, type CoverageDescriptor } from '@framegantry/schema/internal/results'
type ShelterPose = { readonly x: number; readonly z: number; readonly yaw: number }
type Rect = { min: readonly [number, number]; max: readonly [number, number] }
export interface WetCoverage {
  readonly descriptor: CoverageDescriptor
  readonly animated: boolean
  shelterPosesAt(seconds: number): readonly ShelterPose[]
  copyTexels(seconds?: number): Float32Array
  coverageAt(worldXZ: readonly [number, number], seconds: number): number
}

type TexelBounds = readonly [x: number, z: number, width: number, height: number]
const uploadByCoverage = new WeakMap<
  WetCoverage,
  {
    bounds: TexelBounds
    copy(seconds?: number): Float32Array
  }
>()

/** Adapter-only upload footprint; not part of the environment result. */
export function coverageTexelBounds(coverage: WetCoverage): TexelBounds {
  const upload = uploadByCoverage.get(coverage)
  if (!upload) throw new Error('E_COVERAGE_SOURCE')
  return upload.bounds
}

/** Only the authored footprint allocates/copies data in the material path. */
export function copyCoverageUpload(coverage: WetCoverage, seconds?: number): Float32Array {
  const upload = uploadByCoverage.get(coverage)
  if (!upload) throw new Error('E_COVERAGE_SOURCE')
  return upload.copy(seconds)
}

/**
 * 固定矩形雨区与世界地面上的投影遮蔽。遮蔽可按局部时间平移、绕自身中心旋转，
 * 只保存当前取样的网格；逆序、跳转与重放都从同一初态计算。
 */
export function createWetCoverage(input: {
  descriptor: CoverageDescriptor
  rainRect: Rect | null
  /** Adopted contacts that wet this material's own finite surface. */
  impacts?: readonly { event: DomainContact; radius: number; lifetime: number }[]
  shelterRects: readonly Rect[]
  /** World X/Z velocity per rectangle; origins refer to the start of the valid window. */
  shelterVelocities?: readonly (readonly [number, number])[]
  /** Initial yaw and angular speed in the world X/Z plane (radians and radians/s). */
  shelterYaw?: readonly (readonly [number, number])[]
  subsamples: number
  byteLimit: number
  maxSampleTests: number
}): WetCoverage {
  const descriptor = coverageDescriptorSchema.parse(input.descriptor)
  const [width, height] = descriptor.resolution
  const [sizeX, sizeZ] = descriptor.rect.size
  const [originX, , originZ] = descriptor.rect.origin
  const { fromSeconds, toSeconds } = descriptor.validWindow
  if (
    sizeX <= 0 ||
    sizeZ <= 0 ||
    toSeconds <= fromSeconds ||
    !Number.isSafeInteger(input.subsamples) ||
    input.subsamples < 1 ||
    !Number.isSafeInteger(input.byteLimit) ||
    input.byteLimit < 1 ||
    !Number.isSafeInteger(input.maxSampleTests) ||
    input.maxSampleTests < 1 ||
    !Array.isArray(input.shelterRects)
  )
    throw new Error('E_COVERAGE_INPUT')
  const rectangles = [...(input.rainRect === null ? [] : [input.rainRect]), ...input.shelterRects]
  const impacts = input.impacts ?? []
  if (
    !Array.isArray(impacts) ||
    impacts.some(
      ({ event, radius, lifetime }) =>
        !event ||
        event.kind !== 'enter' ||
        event.surfaceId !== descriptor.surfaceId ||
        !Number.isFinite(event.seconds) ||
        !Array.isArray(event.worldPoint) ||
        event.worldPoint.length !== 3 ||
        !event.worldPoint.every(Number.isFinite) ||
        event.worldPoint[1] !== descriptor.rect.origin[1] ||
        !Number.isFinite(radius) ||
        radius <= 0 ||
        !Number.isFinite(lifetime) ||
        lifetime <= 0
    )
  )
    throw Error('E_COVERAGE_IMPACT: inconsistent contact, plane or footprint')
  if (
    rectangles.some(
      (rect) =>
        !rect ||
        !Array.isArray(rect.min) ||
        !Array.isArray(rect.max) ||
        rect.min.length !== 2 ||
        rect.max.length !== 2 ||
        ![...rect.min, ...rect.max].every(Number.isFinite) ||
        rect.min[0] >= rect.max[0] ||
        rect.min[1] >= rect.max[1]
    )
  )
    throw new Error('E_COVERAGE_RECT')
  const velocities = input.shelterVelocities
  const yaw = input.shelterYaw
  const pairArray = (pairs: unknown) =>
    pairs === undefined ||
    (Array.isArray(pairs) &&
      pairs.length === input.shelterRects.length &&
      Array.from(pairs).every(
        (pair) =>
          Array.isArray(pair) &&
          pair.length === 2 &&
          pair.every((value) => typeof value === 'number' && Number.isFinite(value))
      ))
  if (!pairArray(velocities) || !pairArray(yaw)) throw new Error('E_COVERAGE_MOTION')
  const samples = input.subsamples
  const gridWidth = width * samples,
    gridHeight = height * samples
  const sampleCount = gridWidth * gridHeight
  // 预算约束显式分配的 Float32 覆盖网格，不包含调用方持有的输入。
  const peakBytes = width * height * 4
  const sampleTests = sampleCount * (input.shelterRects.length + 1 + impacts.length)
  if (
    ![gridWidth, gridHeight, sampleCount, peakBytes, sampleTests].every(Number.isSafeInteger) ||
    peakBytes > input.byteLimit ||
    sampleTests > input.maxSampleTests
  )
    throw new Error('E_COVERAGE_BUDGET')
  const localX = (worldX: number) => (worldX - originX) / sizeX
  const localZ = (worldZ: number) => (worldZ - originZ) / sizeZ
  // Compare in the descriptor's lattice so adding a large world origin cannot round
  // a subcell center onto a different side of a rain or shelter boundary.
  const localRect = (rect: Rect): Rect => ({
    min: [localX(rect.min[0]), localZ(rect.min[1])],
    max: [localX(rect.max[0]), localZ(rect.max[1])]
  })
  const rain = input.rainRect === null ? null : localRect(input.rainRect)
  const shelters = input.shelterRects.map(localRect)
  // Search the same sample centers used by coverage evaluation. Multiplying
  // a world edge by the resolution and rounding can shift a half-open fence.
  const firstCenterAtOrAfter = (bound: number, count: number) => {
    let lo = 0,
      hi = count
    while (lo < hi) {
      const middle = lo + Math.floor((hi - lo) / 2)
      if ((middle + 0.5) / count < bound) lo = middle + 1
      else hi = middle
    }
    return lo
  }
  const span = (rect: Rect | null) =>
    rect
      ? ([
          firstCenterAtOrAfter(rect.min[0], gridWidth),
          firstCenterAtOrAfter(rect.max[0], gridWidth),
          firstCenterAtOrAfter(rect.min[1], gridHeight),
          firstCenterAtOrAfter(rect.max[1], gridHeight)
        ] as const)
      : ([0, 0, 0, 0] as const)
  const [rainX0, rainX1, rainZ0, rainZ1] = span(rain)
  const impactRegions = impacts
    .map(({ event, radius, lifetime }) => ({
      value: { x: localX(event.worldPoint[0]), z: localZ(event.worldPoint[2]), radius, lifetime },
      start: event.seconds,
      lifetime
    }))
    .sort((a, b) => a.start - b.start)
  const effect = prepareEffectWindow(impactRegions)
  const areas = [
    span(rain),
    ...impactRegions.map(({ value: { x, z, radius } }) =>
      span({ min: [x - radius / sizeX, z - radius / sizeZ], max: [x + radius / sizeX, z + radius / sizeZ] })
    )
  ].filter(([x0, x1, z0, z1]) => x0 < x1 && z0 < z1)
  const hasCoverage = areas.length > 0
  const area = areas.reduce(
    ([x0, x1, z0, z1], v) => [Math.min(x0, v[0]), Math.max(x1, v[1]), Math.min(z0, v[2]), Math.max(z1, v[3])] as const,
    [gridWidth, 0, gridHeight, 0] as const
  )
  const [cellX0, cellX1, cellZ0, cellZ1] = hasCoverage
    ? [
        Math.floor(area[0] / samples),
        Math.ceil(area[1] / samples),
        Math.floor(area[2] / samples),
        Math.ceil(area[3] / samples)
      ]
    : [0, 0, 0, 0]
  const inside = (rect: Rect, x: number, z: number) =>
    x >= rect.min[0] && x < rect.max[0] && z >= rect.min[1] && z < rect.max[1]
  const cropWidth = cellX1 - cellX0
  const cropHeight = cellZ1 - cellZ0
  const values = new Float32Array(cropWidth * cropHeight)
  const motion = input.shelterRects.map((rect, i) => {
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
  const moving = impacts.length > 0 || motion.some(({ vx, vz, rate }) => vx !== 0 || vz !== 0 || rate !== 0)
  function shelterPosesAt(seconds: number): readonly ShelterPose[] {
    if (!Number.isFinite(seconds)) throw new Error('E_COVERAGE_TIME')
    const elapsed = Math.max(0, Math.min(toSeconds, seconds) - fromSeconds)
    return motion.map(({ vx, vz, angle, rate }) => ({
      x: vx === 0 ? 0 : vx * elapsed,
      z: vz === 0 ? 0 : vz * elapsed,
      yaw: rate === 0 ? angle : angle + rate * elapsed
    }))
  }
  let computedAt: number | undefined
  function gridAt(seconds: number) {
    if (!Number.isFinite(seconds) || seconds < fromSeconds || seconds >= toSeconds) throw new Error('E_COVERAGE_TIME')
    if (computedAt === seconds || (!moving && computedAt !== undefined)) return values
    const placed = shelterPosesAt(seconds).map((pose, i) => {
      const rect = shelters[i]!
      const x = pose.x / sizeX,
        z = pose.z / sizeZ
      if (pose.yaw === 0) {
        const translated: Rect = { min: [rect.min[0] + x, rect.min[1] + z], max: [rect.max[0] + x, rect.max[1] + z] }
        return (sx: number, sz: number) => inside(translated, sx, sz)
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
    if (impactRegions.length) {
      const visible: Array<{ x: number; z: number; radius: number; wetness: number }> = []
      effect.forEachAt(seconds, ({ x, z, radius, lifetime }, age) => {
        if (age < lifetime) visible.push({ x, z, radius, wetness: 1 - age / lifetime })
      })
      for (let row = 0; row < cropHeight; row++)
        for (let col = 0; col < cropWidth; col++) {
          let sum = 0
          for (let j = 0; j < samples; j++)
            for (let i = 0; i < samples; i++) {
              const sx = ((col + cellX0) * samples + i + 0.5) / gridWidth
              const sz = ((row + cellZ0) * samples + j + 0.5) / gridHeight
              let sample = rain && inside(rain, sx, sz) && !placed.some((contains) => contains(sx, sz)) ? 1 : 0
              for (const region of visible) {
                if (
                  region.wetness > sample &&
                  Math.hypot((sx - region.x) * sizeX, (sz - region.z) * sizeZ) < region.radius
                )
                  sample = region.wetness
              }
              sum += sample
            }
          values[row * cropWidth + col] = sum / (samples * samples)
        }
    } else {
      for (let y = cellZ0; y < cellZ1; y++) {
        const startZ = Math.max(y * samples, rainZ0)
        const endZ = Math.min((y + 1) * samples, rainZ1)
        for (let x = cellX0; x < cellX1; x++) {
          const startX = Math.max(x * samples, rainX0)
          const endX = Math.min((x + 1) * samples, rainX1)
          let sum = (endX - startX) * (endZ - startZ)
          if (placed.length)
            for (let rz = startZ; rz < endZ; rz++)
              for (let rx = startX; rx < endX; rx++) {
                const sampleX = (rx + 0.5) / gridWidth
                const sampleZ = (rz + 0.5) / gridHeight
                if (placed.some((contains) => contains(sampleX, sampleZ))) sum--
              }
          values[(y - cellZ0) * cropWidth + x - cellX0] = sum / (samples * samples)
        }
      }
    }
    computedAt = seconds
    return values
  }
  Object.freeze(descriptor.owner)
  Object.freeze(descriptor.rect.origin)
  Object.freeze(descriptor.rect.size)
  Object.freeze(descriptor.rect)
  Object.freeze(descriptor.resolution)
  Object.freeze(descriptor.validWindow)
  Object.freeze(descriptor)
  const texelBounds: TexelBounds = hasCoverage ? [cellX0, cellZ0, cropWidth, cropHeight] : [0, 0, 0, 0]
  const coverage = Object.freeze({
    descriptor,
    animated: moving,
    shelterPosesAt,
    copyTexels(seconds = fromSeconds) {
      const sampled = gridAt(seconds)
      const full = new Float32Array(width * height)
      for (let z = 0; z < cropHeight; z++)
        full.set(sampled.subarray(z * cropWidth, (z + 1) * cropWidth), (z + cellZ0) * width + cellX0)
      return full
    },
    coverageAt(worldXZ: readonly [number, number], seconds: number) {
      if (!Number.isFinite(seconds) || seconds < fromSeconds || seconds >= toSeconds) throw new Error('E_COVERAGE_TIME')
      if (!Array.isArray(worldXZ) || worldXZ.length !== 2 || !worldXZ.every(Number.isFinite))
        throw new Error('E_COVERAGE_POINT')
      const x = localX(worldXZ[0]),
        y = localZ(worldXZ[1])
      if (x < 0 || x >= 1 || y < 0 || y >= 1) return 0
      const localCol = Math.floor(x * width) - cellX0
      const localRow = Math.floor(y * height) - cellZ0
      if (localCol < 0 || localCol >= cropWidth || localRow < 0 || localRow >= cropHeight) return 0
      return gridAt(seconds)[localRow * cropWidth + localCol]!
    }
  })
  uploadByCoverage.set(coverage, {
    bounds: Object.freeze(texelBounds),
    copy: (seconds = fromSeconds) => gridAt(seconds).slice()
  })
  return coverage
}
