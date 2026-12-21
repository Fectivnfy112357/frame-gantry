import type { Vec3 } from '@framegantry/schema'
import { compareDomainContacts, waterContactProvenance } from '../motion/contact-replay.ts'
import { prepareRotatingFootprintContacts } from '../motion/rotating-contact.ts'
import { fail } from '../validate.ts'
import type { WaterRotation } from './water.ts'

/**
 * One clock and fixed pivot own the visible plane and its stationary-point
 * crossings. The motion solver publishes even side crossings in scene space;
 * legitimate wave sources are projected onto the same moving plane at entry.
 */
export function prepareWaterRotation(input: WaterRotation, size: readonly [number, number], level: number, to: number) {
  const { initialYaw, radiansPerSecond, stationaryPoints } = input
  const sweep = radiansPerSecond * to
  if (
    !(to > 0) ||
    !Number.isFinite(to) ||
    !Number.isFinite(sweep) ||
    Math.abs(sweep / (2 * Math.PI)) >= Number.MAX_SAFE_INTEGER
  )
    fail('E_DOMAIN_WATER_MOTION', '/water/rotation', 'unrepresentable source span')
  const partId = 'point'
  const surfaceId = 'water'
  function yawAt(seconds: number) {
    const yaw = initialYaw + radiansPerSecond * seconds
    if (!(seconds >= 0 && seconds < to) || !Number.isFinite(yaw))
      fail('E_DOMAIN_WATER_MOTION', '/water/rotation', 'water pose must belong to the prepared source span')
    return yaw
  }
  const groups = stationaryPoints.map(({ id, point: worldPoint, maxRoots }) => {
    const source = { from: 0, to }
    const identity = { subjectId: id, partId, surfaceId }
    const read = prepareRotatingFootprintContacts(
      {
        identity,
        source,
        point: worldPoint,
        pivot: [0, level, 0],
        halfSize: [size[0] / 2, size[1] / 2],
        level,
        radiansPerSecond,
        maxRoots
      },
      initialYaw
    )
    const rows = read(source)
    const contacts = rows.map(({ event }) => event)
    const version = JSON.stringify([
      'water-rotation',
      identity,
      worldPoint,
      size,
      level,
      initialYaw,
      radiansPerSecond,
      source
    ])
    return {
      rows,
      waves: {
        contacts,
        wakes: [],
        source: waterContactProvenance(
          version,
          contacts,
          rows.find((row) => row.isInitialOverlap)?.event
        ).contactSource(surfaceId)
      }
    }
  })
  const contacts = Object.freeze(
    groups.flatMap(({ rows }) => rows).sort((a, b) => compareDomainContacts(a.event, b.event))
  )
  return {
    contacts,
    waveSources: groups.map(({ waves }) => waves),
    yawAt,
    localImpact({ seconds, worldPoint: [x, , z] }: { seconds: number; worldPoint: Vec3 }) {
      // Motion proved the side crossing. Do not retest its inclusive
      // boundary in a differently rounded basis or reset waves at exit.
      const yaw = yawAt(seconds)
      const c = Math.cos(yaw)
      const s = Math.sin(yaw)
      return [c * x - s * z, s * x + c * z] as const
    }
  }
}
