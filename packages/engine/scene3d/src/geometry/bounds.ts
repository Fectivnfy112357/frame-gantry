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
