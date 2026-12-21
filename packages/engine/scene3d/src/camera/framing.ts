import type { Vec3 } from '@framegantry/schema'
import * as THREE from 'three'

export type ObservedShotFraming = ReadonlyArray<{
  from: number
  to: number
  center: Vec3
  halfExtents: Vec3
  aspect: number
  referenceUp: Vec3
}>

function frameProjection(offset: Vec3, rollDeg: number, fov: number, aspect: number, referenceUp: Vec3) {
  // 用 hypot 和逐项除法保留极大、极小视距，避免平方溢出或倒数上溢。
  const length = Math.hypot(...offset)
  const forward = new THREE.Vector3(offset[0] / length, offset[1] / length, offset[2] / length)
  const right = new THREE.Vector3(...referenceUp).cross(forward)
  const horizontal = Math.hypot(right.x, right.y, right.z)
  if (
    !Number.isFinite(length) ||
    !Number.isFinite(horizontal) ||
    horizontal <= 1e-6 ||
    !Number.isFinite(aspect) ||
    aspect <= 0
  )
    return undefined
  right.set(right.x / horizontal, right.y / horizontal, right.z / horizontal)
  const up = forward.clone().cross(right)
  const roll = (rollDeg * Math.PI) / 180
  const cos = Math.cos(roll),
    sin = Math.sin(roll)
  const xAxis = right.clone().multiplyScalar(cos).addScaledVector(up, sin)
  const yAxis = up.clone().multiplyScalar(cos).addScaledVector(right, -sin)
  const p = new THREE.Vector3()
  const tanY = Math.tan((fov * Math.PI) / 360)
  return {
    length,
    corner(x: number, y: number, z: number) {
      p.set(x, y, z)
      return { z: p.dot(forward), x: p.dot(xAxis) / (tanY * aspect), y: p.dot(yAxis) / tanY }
    }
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
      [min[2]!, max[2]!].map((z) => projection.corner(x - target[0]!, y - target[1]!, z - target[2]!))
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
  const matrix = new THREE.Matrix4().fromArray(viewProjection)
  const corner = new THREE.Vector4()
  let minX = Infinity,
    maxX = -Infinity,
    minY = Infinity,
    maxY = -Infinity,
    depthFit = true,
    fit = true
  for (const x of [bounds.min[0], bounds.max[0]])
    for (const y of [bounds.min[1], bounds.max[1]])
      for (const z of [bounds.min[2], bounds.max[2]]) {
        // 必须先排除观察者背后的角点，Vector3.applyMatrix4 已做除法，不能替代。
        const { w } = corner.set(x, y, z, 1).applyMatrix4(matrix)
        if (!Number.isFinite(w) || w <= 0) return undefined
        const u = corner.x / w,
          v = corner.y / w,
          depth = corner.z / w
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
