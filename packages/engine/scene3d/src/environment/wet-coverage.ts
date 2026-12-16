import { coverageDescriptorSchema, type CoverageDescriptor } from '@framegantry/schema/internal/results'
type Rect = { min: readonly [number, number]; max: readonly [number, number] }
export interface WetCoverage {
  readonly descriptor: CoverageDescriptor
  copyTexels(seconds?: number): Float32Array
  coverageAt(worldXZ: readonly [number, number], seconds: number): number
}

/**
 * 固定矩形雨区与世界地面上的投影遮蔽。遮蔽可按局部时间作平移，
 * 只保存当前取样的网格；逆序、跳转与重放都从同一初态计算。
 */
export function createWetCoverage(input: {
  descriptor: CoverageDescriptor
  rainRect: Rect
  shelterRects: readonly Rect[]
  /** World X/Z velocity per rectangle; origins refer to the start of the valid window. */
  shelterVelocities?: readonly (readonly [number, number])[]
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
  const rectangles = [input.rainRect, ...input.shelterRects]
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
  if (
    velocities !== undefined &&
    (!Array.isArray(velocities) ||
      velocities.length !== input.shelterRects.length ||
      Array.from(velocities).some(
        (velocity) => !Array.isArray(velocity) || velocity.length !== 2 || !velocity.every(Number.isFinite)
      ))
  )
    throw new Error('E_COVERAGE_MOTION')
  const samples = input.subsamples
  const gridWidth = width * samples,
    gridHeight = height * samples
  const sampleCount = gridWidth * gridHeight
  // 预算约束显式分配的 Float32 覆盖网格，不包含调用方持有的输入。
  const peakBytes = width * height * 4
  const sampleTests = sampleCount * (input.shelterRects.length + 1)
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
  const rain = localRect(input.rainRect)
  const shelters = input.shelterRects.map(localRect)
  const inside = (rect: Rect, x: number, z: number) =>
    x >= rect.min[0] && x < rect.max[0] && z >= rect.min[1] && z < rect.max[1]
  const values = new Float32Array(width * height)
  const speeds: ReadonlyArray<readonly [number, number]> = velocities?.map(([x, z]) => [x / sizeX, z / sizeZ]) ?? []
  const moving = speeds.some(([x, z]) => x !== 0 || z !== 0)
  if (
    moving &&
    (!Number.isFinite(toSeconds - fromSeconds) ||
      speeds.some(
        ([x, z]) => !Number.isFinite(x * (toSeconds - fromSeconds)) || !Number.isFinite(z * (toSeconds - fromSeconds))
      ))
  )
    throw new Error('E_COVERAGE_MOTION')
  let computedAt: number | undefined
  function gridAt(seconds: number) {
    if (!Number.isFinite(seconds) || seconds < fromSeconds || seconds >= toSeconds) throw new Error('E_COVERAGE_TIME')
    if (computedAt === seconds || (!moving && computedAt !== undefined)) return values
    const elapsed = seconds - fromSeconds
    const placed = moving
      ? shelters.map((rect, i): Rect => {
          const [vx, vz] = speeds[i]!
          const x = vx * elapsed,
            z = vz * elapsed
          return { min: [rect.min[0] + x, rect.min[1] + z], max: [rect.max[0] + x, rect.max[1] + z] }
        })
      : shelters
    for (let y = 0; y < height; y++)
      for (let x = 0; x < width; x++) {
        let sum = 0
        for (let sy = 0; sy < samples; sy++)
          for (let sx = 0; sx < samples; sx++) {
            const sampleX = (x * samples + sx + 0.5) / gridWidth
            const sampleZ = (y * samples + sy + 0.5) / gridHeight
            if (inside(rain, sampleX, sampleZ) && !placed.some((rect) => inside(rect, sampleX, sampleZ))) sum++
          }
        values[y * width + x] = sum / (samples * samples)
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
  return Object.freeze({
    descriptor,
    copyTexels: (seconds = fromSeconds) => gridAt(seconds).slice(),
    coverageAt(worldXZ: readonly [number, number], seconds: number) {
      if (!Number.isFinite(seconds) || seconds < fromSeconds || seconds >= toSeconds) throw new Error('E_COVERAGE_TIME')
      if (!Array.isArray(worldXZ) || worldXZ.length !== 2 || !worldXZ.every(Number.isFinite))
        throw new Error('E_COVERAGE_POINT')
      const x = localX(worldXZ[0]),
        y = localZ(worldXZ[1])
      if (x < 0 || x >= 1 || y < 0 || y >= 1) return 0
      return gridAt(seconds)[Math.floor(y * height) * width + Math.floor(x * width)]!
    }
  })
}
