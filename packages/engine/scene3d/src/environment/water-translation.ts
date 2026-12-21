import type { Vec3 } from '@framegantry/schema'
import { prepareAffineContacts } from '../motion/contact.ts'
import { compareDomainContacts, waterContactProvenance } from '../motion/contact-replay.ts'
import { fail } from '../validate.ts'
import type { WaterTranslation } from './water.ts'

/** A finite water footprint and its stationary witnesses share one affine source clock. */
export function prepareWaterTranslation(
  input: WaterTranslation,
  size: readonly [number, number],
  level: number,
  to: number
) {
  const { offset, velocity, stationaryPoints } = input
  const field = '/water/translation'
  const source = { from: 0, to }
  const initial: Vec3 = [offset[0], level + offset[1], offset[2]]
  const at = (seconds: number): Vec3 => [
    initial[0] + velocity[0] * seconds,
    initial[1] + velocity[1] * seconds,
    initial[2] + velocity[2] * seconds
  ]
  const [hx, hz] = [size[0] / 2, size[1] / 2]
  const endpoint = at(to)
  if (
    !(to > 0) ||
    !Number.isFinite(to) ||
    [initial, endpoint].some(
      ([x, y, z]) =>
        ![x - hx, x + hx, y, z - hz, z + hz].every(Number.isFinite) ||
        !(x - hx < x && x < x + hx && z - hz < z && z < z + hz)
    ) ||
    velocity.some((v, axis) => v !== 0 && endpoint[axis] === initial[axis])
  )
    fail('E_DOMAIN_WATER_MOTION', field, 'unrepresentable translated source span')
  function positionAt(seconds: number) {
    if (!(seconds >= 0 && seconds < to))
      fail('E_DOMAIN_WATER_MOTION', field, 'water pose must belong to the prepared source span')
    return at(seconds)
  }
  const groups = stationaryPoints.map(({ id, point, maxRoots }) => {
    const identity = { subjectId: id, partId: 'point', surfaceId: 'water' }
    const rows = prepareAffineContacts({
      identity,
      source,
      position: point,
      velocity: [0, 0, 0],
      surfaces: [
        {
          id: identity.surfaceId,
          mode: 'permeable',
          min: [initial[0] - hx, null, initial[2] - hz],
          max: [initial[0] + hx, initial[1], initial[2] + hz],
          velocity
        }
      ]
    })(source)
    if (rows.filter((row) => !row.isInitialOverlap).length > maxRoots)
      fail('E_DOMAIN_WATER_MOTION', field + '/stationaryPoints/' + id, 'crossings exceed the declared root budget')
    const contacts = rows.map(({ event }) => event)
    const version = JSON.stringify(['water-translation', identity, point, size, initial, velocity, source])
    return {
      rows,
      waves: {
        contacts,
        wakes: [],
        source: waterContactProvenance(
          version,
          contacts,
          rows.find((row) => row.isInitialOverlap)?.event
        ).contactSource(identity.surfaceId)
      }
    }
  })
  return {
    contacts: Object.freeze(groups.flatMap(({ rows }) => rows).sort((a, b) => compareDomainContacts(a.event, b.event))),
    waveSources: groups.map(({ waves }) => waves),
    positionAt,
    localImpact({ seconds, worldPoint: [x, , z] }: { seconds: number; worldPoint: Vec3 }) {
      const [cx, , cz] = positionAt(seconds)
      return [x - cx, z - cz] as const
    }
  }
}
