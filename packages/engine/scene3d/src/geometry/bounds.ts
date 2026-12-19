import type { Vec3, WorldBounds } from '@framegantry/schema'
import { ModelDocError } from '../model-doc.ts'
import { unitDirection } from './unit-direction.ts'

const finite = (point: readonly number[]) => Array.isArray(point) && point.length === 3 && point.every(Number.isFinite)

/** The producer supplies the object at the committed sample; do not retain a mutable Three box. */
export function snapshotBounds(T: any, objectId: string, object: any, seconds: number): WorldBounds {
  if (!objectId || !object?.isObject3D || !Number.isFinite(seconds))
    throw new ModelDocError('E_BOUNDS_INPUT', '/bounds', 'expected object identity and finite sample time')
  object.updateWorldMatrix(true, true)
  const box = new T.Box3().setFromObject(object, true)
  const min: Vec3 = box.min.toArray()
  const max: Vec3 = box.max.toArray()
  if (box.isEmpty() || !finite(min) || !finite(max))
    throw new ModelDocError('E_BOUNDS_EMPTY', '/bounds/' + objectId, 'expected finite object geometry')
  return { objectId, seconds, min, max }
}

export interface OccluderQuery {
  blockersOf(seconds: number, from: Vec3, to: Vec3): { objectId: string; distance: number }[]
}

/** Coarse blockers only. Projected or material-dependent visibility belongs to the reader. */
export function createOccluderQuery(T: any, boundsAt: (seconds: number) => readonly WorldBounds[]): OccluderQuery {
  return {
    blockersOf(seconds, from, to) {
      if (!Number.isFinite(seconds) || !finite(from) || !finite(to))
        throw new ModelDocError('E_BOUNDS_INPUT', '/ray', 'expected finite segment')
      const origin = new T.Vector3(...from)
      const delta = new T.Vector3(...to).sub(origin)
      const length = Math.hypot(delta.x, delta.y, delta.z)
      const direction = unitDirection(delta)
      if (!Number.isFinite(length) || !direction)
        throw new ModelDocError('E_BOUNDS_INPUT', '/ray', 'expected nonzero finite segment')
      const ray = new T.Ray(origin, direction)
      const ids = new Set<string>()
      return boundsAt(seconds)
        .flatMap(({ objectId, seconds: time, min, max }) => {
          const pointer = '/bounds/' + objectId
          if (time !== seconds) throw new ModelDocError('E_BOUNDS_TIME', pointer, 'bounds are not from this sample')
          if (!objectId || ids.has(objectId) || !finite(min) || !finite(max) || min.some((n, i) => n > max[i]!))
            throw new ModelDocError('E_BOUNDS_INPUT', pointer, 'expected unique object and finite ordered bounds')
          ids.add(objectId)
          const box = new T.Box3(new T.Vector3(...min), new T.Vector3(...max))
          const p = box.containsPoint(origin) ? origin : ray.intersectBox(box, new T.Vector3())
          if (!p) return []
          const distance = Math.hypot(p.x - origin.x, p.y - origin.y, p.z - origin.z)
          return distance < length ? [{ objectId, distance }] : []
        })
        .sort((a, b) => a.distance - b.distance || (a.objectId < b.objectId ? -1 : a.objectId > b.objectId ? 1 : 0))
    }
  }
}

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
