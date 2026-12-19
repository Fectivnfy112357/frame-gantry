import type { Vec3 } from '@framegantry/schema'

export type ObservedShotFraming = ReadonlyArray<{
  from: number
  to: number
  center: Vec3
  halfExtents: Vec3
  aspect: number
  referenceUp: Vec3
}>

const dot = (a: readonly number[], b: readonly number[]) => a.reduce((sum, n, i) => sum + n * b[i]!, 0)

const cross = ([x, y, z]: Vec3, [a, b, c]: Vec3): Vec3 => [y * c - z * b, z * a - x * c, x * b - y * a]

function frameProjection(offset: Vec3, rollDeg: number, fov: number, aspect: number, referenceUp: Vec3) {
  const length = Math.hypot(...offset)
  const forward = offset.map((n) => n / length) as Vec3
  const crossUp = cross(referenceUp, forward)
  const horizontal = Math.hypot(...crossUp)
  if (
    !Number.isFinite(length) ||
    !Number.isFinite(horizontal) ||
    horizontal <= 1e-6 ||
    !Number.isFinite(aspect) ||
    aspect <= 0
  )
    return undefined
  const right = crossUp.map((n) => n / horizontal) as Vec3
  const up = cross(forward, right)
  const roll = (rollDeg * Math.PI) / 180
  const cos = Math.cos(roll),
    sin = Math.sin(roll)
  const xAxis = right.map((n, i) => n * cos + up[i]! * sin)
  const yAxis = up.map((n, i) => n * cos - right[i]! * sin)
  const tanY = Math.tan((fov * Math.PI) / 360)
  return {
    length,
    corner: (p: readonly number[]) => ({
      z: dot(p, forward),
      x: dot(p, xAxis) / (tanY * aspect),
      y: dot(p, yAxis) / tanY
    })
  }
}

type ProjectedCorner = { x: number; y: number; z: number }
function projectedCorners(
  projection: NonNullable<ReturnType<typeof frameProjection>>,
  min: readonly number[],
  max: readonly number[],
  target: readonly number[]
): ProjectedCorner[] {
  return [min[0]!, max[0]!].flatMap((x) =>
    [min[1]!, max[1]!].flatMap((y) =>
      [min[2]!, max[2]!].map((z) => projection.corner([x - target[0]!, y - target[1]!, z - target[2]!]))
    )
  )
}

function projectedFrame(corners: readonly ProjectedCorner[], distance: number) {
  let minY = Infinity,
    maxY = -Infinity,
    fit = true
  for (const { x, y, z } of corners) {
    const depth = distance - z
    if (depth <= 0) return undefined
    const u = x / depth,
      v = y / depth
    if (![u, v].every(Number.isFinite)) return undefined
    minY = Math.min(minY, v)
    maxY = Math.max(maxY, v)
    fit = fit && Math.abs(u) <= 1 + 1e-12 && Math.abs(v) <= 1 + 1e-12
  }
  return { height: (maxY - minY) / 2, fit }
}

/** Recheck that the subject really obeys the authored framing from the adopted
 * viewport, not only at the surveyed bounding-box center. */
export function readShotFraming(viewProjection: readonly number[], bounds: { min: Vec3; max: Vec3 }) {
  if (viewProjection.length !== 16 || !viewProjection.every(Number.isFinite)) return undefined
  let minX = Infinity,
    maxX = -Infinity,
    minY = Infinity,
    maxY = -Infinity,
    depthFit = true,
    fit = true
  for (const x of [bounds.min[0], bounds.max[0]])
    for (const y of [bounds.min[1], bounds.max[1]])
      for (const z of [bounds.min[2], bounds.max[2]]) {
        const row = (at: number) =>
          viewProjection[at]! * x + viewProjection[4 + at]! * y + viewProjection[8 + at]! * z + viewProjection[12 + at]!
        const w = row(3)
        if (!Number.isFinite(w) || w <= 0) return undefined
        const u = row(0) / w,
          v = row(1) / w,
          depth = row(2) / w
        if (![u, v, depth].every(Number.isFinite)) return undefined
        minX = Math.min(minX, u)
        maxX = Math.max(maxX, u)
        depthFit = depthFit && Math.abs(depth) <= 1 + 1e-12
        minY = Math.min(minY, v)
        maxY = Math.max(maxY, v)
        fit = fit && Math.abs(u) <= 1 + 1e-12 && Math.abs(v) <= 1 + 1e-12 && Math.abs(depth) <= 1 + 1e-12
      }
  const loss = (min: number, max: number) => {
    if (min >= -1 - 1e-12 && max <= 1 + 1e-12) return 0
    if (min === max) return 1
    return 1 - Math.max(0, Math.min(1, max) - Math.max(-1, min)) / (max - min)
  }
  return { height: (maxY - minY) / 2, fit, depthFit, crop: Math.max(loss(minX, maxX), loss(minY, maxY)) }
}

/** Use actual frustum occupancy. An impossible explicit proportion yields a
 * safe distance for evidence collection but must not be adopted. */
export function fitObservedDistance(
  pose: { position: Vec3; roll: number; fov: number },
  framing: ObservedShotFraming[number],
  proportion: number,
  permitCrop = false
): number {
  const projection = frameProjection(pose.position, pose.roll, pose.fov, framing.aspect, framing.referenceUp)
  if (!projection) throw new Error('E_CAMERA_SELECTION: cannot frame the admitted subject at this elevation/aspect')
  const extents = framing.halfExtents
  const corners = projectedCorners(
    projection,
    extents.map((x) => -x),
    extents,
    [0, 0, 0]
  )
  const minimum =
    Math.max(...corners.map(({ x, y, z }) => z + (permitCrop ? 0 : Math.max(Math.abs(x), Math.abs(y)))), 1e-8) *
    (1 + 1e-12)
  let low = minimum
  if ((projectedFrame(corners, low)?.height ?? 0) <= proportion) return low
  let high = Math.max(low * 2, projection.length)
  while ((projectedFrame(corners, high)?.height ?? 0) > proportion) high *= 2
  if (!Number.isFinite(high)) throw new Error('E_CAMERA_SELECTION: cannot certify a finite subject distance')
  for (let step = 0; step < 56; step++) {
    const mid = (low + high) / 2
    if (projectedFrame(corners, mid)!.height > proportion) low = mid
    else high = mid
  }
  return high
}
