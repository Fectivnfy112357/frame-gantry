import type { DomainContact, Vec3 } from '@framegantry/schema'
import { descendingGapEntry, type DescendingGapSpan } from './continuous-crossing.ts'

type ContactIdentity = Pick<DomainContact, 'subjectId' | 'partId' | 'surfaceId' | 'crossingIndex'>
type PointSample = Readonly<{ point: Vec3; velocity: Vec3 }>
type SurfaceSample = Readonly<{ point: Vec3; normal: Vec3; velocity: Vec3 }>
type Window = Readonly<{ from: number; to: number }>

function finite(value: Vec3): boolean {
  return Array.isArray(value) && value.length === 3 && value.every(Number.isFinite)
}

/** The motion owner supplies the final endpoint trajectory and a certified
 * descending bracket; the surface owner projects it to the bounded surface
 * and supplies that point's velocity. This operator has no subject-specific
 * shape, pose, water, rendering or event side effects.
 */
export function firstSurfaceEntry({
  identity,
  span,
  sourceOrigin,
  visibility,
  endpointAt,
  surfaceAt
}: {
  identity: ContactIdentity
  span: DescendingGapSpan
  sourceOrigin: number
  visibility: Window
  endpointAt(elapsed: number): PointSample
  surfaceAt(elapsed: number, endpoint: Vec3): SurfaceSample | null
}): { event: DomainContact | null; elapsed: number; residual: number; iterations: number } | null {
  const { subjectId, partId, surfaceId, crossingIndex } = identity
  if (
    !subjectId ||
    !partId ||
    !surfaceId ||
    !Number.isSafeInteger(crossingIndex) ||
    crossingIndex < 0 ||
    ![sourceOrigin, visibility.from, visibility.to].every(Number.isFinite) ||
    visibility.to <= visibility.from
  )
    throw new Error('E_CONTACT_INPUT: invalid identity or source window')
  const crossing = descendingGapEntry(span)
  if (!crossing) return null
  const { seconds: local, residual, iterations } = crossing
  const seconds = sourceOrigin + local
  if (
    !Number.isFinite(seconds) ||
    (local !== 0 && seconds === sourceOrigin) ||
    (local !== span.to && seconds === sourceOrigin + span.to)
  )
    throw new Error('E_CONTACT_TIME: crossing loses source precision')
  const empty = { event: null, elapsed: local, residual, iterations }
  if (seconds < visibility.from || seconds >= visibility.to) return empty
  const endpoint = endpointAt(local)
  if (!finite(endpoint.point) || !finite(endpoint.velocity)) throw new Error('E_CONTACT_INPUT: invalid endpoint sample')
  const surface = surfaceAt(local, endpoint.point)
  if (!surface) return empty
  if (!finite(surface.point) || !finite(surface.normal) || !finite(surface.velocity))
    throw new Error('E_CONTACT_INPUT: invalid surface sample')
  const normalLength = Math.hypot(...surface.normal)
  if (!Number.isFinite(normalLength) || normalLength === 0) throw new Error('E_CONTACT_INPUT: unusable normal')
  const worldPoint = [...surface.point] as Vec3
  const worldNormal = surface.normal.map((v) => v / normalLength) as Vec3
  const relativeVelocity = endpoint.velocity.map((v, i) => v - surface.velocity[i]!) as Vec3
  if (!finite(relativeVelocity)) throw new Error('E_CONTACT_INPUT: relative velocity is not representable')
  const speedScale = Math.max(...relativeVelocity.map(Math.abs))
  const along = speedScale && relativeVelocity.reduce((sum, v, i) => sum + (v / speedScale) * worldNormal[i]!, 0)
  if (along > 0) throw new Error('E_CONTACT_INPUT: entering bracket contradicts relative normal velocity')
  Object.freeze(worldPoint)
  Object.freeze(worldNormal)
  Object.freeze(relativeVelocity)
  return {
    event: Object.freeze({ ...identity, kind: 'enter', seconds, worldPoint, worldNormal, relativeVelocity }),
    elapsed: local,
    residual,
    iterations
  }
}
