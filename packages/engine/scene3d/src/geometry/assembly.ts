import type { Vec3 } from '@framegantry/schema'
import { ModelDocError } from '../model-doc.ts'
import { unitDirection } from './unit-direction.ts'

interface Mechanism {
  track: { pivot: Vec3; axis: Vec3 }
  part: { pivot: Vec3; axis: Vec3 }
  limit: readonly [number, number]
}

export function createSlideAssembly(T: any, { track, part, limit }: Mechanism) {
  const vector = (value: Vec3, where: string) => {
    if (value.length !== 3 || !value.every(Number.isFinite))
      throw new ModelDocError('E_MECHANISM_VECTOR', where, 'expected three finite coordinates')
    return new T.Vector3(...value)
  }
  const axis = (value: Vec3, where: string) => {
    const v = unitDirection(vector(value, where))
    if (!v) throw new ModelDocError('E_MECHANISM_AXIS', where, 'expected a finite nonzero axis')
    return v
  }
  const [lo, hi] = limit
  if (!Number.isFinite(lo) || !Number.isFinite(hi) || lo > hi)
    throw new ModelDocError('E_MECHANISM_LIMIT', '/limit', 'expected ordered finite travel limits')
  const target = vector(track.pivot, '/track/pivot'),
    origin = vector(part.pivot, '/part/pivot')
  const tangent = axis(track.axis, '/track/axis'),
    follower = axis(part.axis, '/part/axis')
  const q = new T.Quaternion().setFromUnitVectors(follower, tangent)
  const offset = origin.applyQuaternion(q)
  return {
    at(distance: number) {
      if (!Number.isFinite(distance))
        throw new ModelDocError('E_MECHANISM_DISTANCE', '/distance', 'expected finite travel')
      const achieved = Math.min(hi, Math.max(lo, distance))
      const pivot = target.clone().addScaledVector(tangent, achieved)
      const position = pivot.clone().sub(offset)
      if (!position.toArray().every(Number.isFinite) || !pivot.toArray().every(Number.isFinite))
        throw new ModelDocError('E_MECHANISM_RANGE', '/distance', 'translated mechanism is not representable')
      const local = new T.Matrix4().makeRotationFromQuaternion(q).setPosition(position)
      return {
        local,
        pivot: pivot.toArray() as Vec3,
        distance: achieved,
        limit: [lo, hi] as const,
        limited: distance !== achieved
      }
    }
  }
}
