import type { Vec3, WorldBounds } from '@framegantry/schema'

/** Exact world AABB of the addressed draw vertices, not geometry cache or scene descendants. */
export function snapshotDrawnBounds(
  objectId: string,
  seconds: number,
  meshes: ReadonlyArray<{
    geometry: {
      index: { count: number; getX(i: number): number } | null
      attributes: {
        position: { count: number; getX(i: number): number; getY(i: number): number; getZ(i: number): number }
      }
      drawRange: { start: number; count: number }
    }
    matrixWorld: { elements: readonly number[] }
  }>
): WorldBounds | null {
  if (!objectId || !Number.isFinite(seconds) || !meshes.length) return null
  const min: Vec3 = [Infinity, Infinity, Infinity]
  const max: Vec3 = [-Infinity, -Infinity, -Infinity]
  for (const { geometry, matrixWorld } of meshes) {
    const {
      index,
      attributes: { position },
      drawRange: { start, count }
    } = geometry
    const m = matrixWorld.elements
    const end = Math.min(index?.count ?? position.count, start + count)
    if (
      m.length !== 16 ||
      !m.every(Number.isFinite) ||
      m[3] !== 0 ||
      m[7] !== 0 ||
      m[11] !== 0 ||
      m[15] !== 1 ||
      !Number.isSafeInteger(start) ||
      start < 0 ||
      !Number.isSafeInteger(end) ||
      end - start < 3 ||
      (end - start) % 3 !== 0
    )
      return null
    for (let i = start; i < end; i++) {
      const p = index ? index.getX(i) : i
      if (!Number.isSafeInteger(p) || p < 0 || p >= position.count) return null
      const x = position.getX(p),
        y = position.getY(p),
        z = position.getZ(p)
      for (let axis = 0; axis < 3; axis++) {
        const value = x * m[axis]! + y * m[axis + 4]! + z * m[axis + 8]! + m[axis + 12]!
        if (!Number.isFinite(value)) return null
        min[axis] = Math.min(min[axis]!, value)
        max[axis] = Math.max(max[axis]!, value)
      }
    }
  }
  return { objectId, seconds, min, max }
}
