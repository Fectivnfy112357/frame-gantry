import type { DomainContact, Vec3 } from '@framegantry/schema'

type Window = Readonly<{ from: number; to: number }>
type Identity = Pick<DomainContact, 'subjectId' | 'partId'>
/** Bounds are relative to the surface's reference location at source start. Null minY is open below. */
type Surface = Readonly<{
  id: string
  mode: 'permeable' | 'blocking'
  min: readonly [number, number | null, number]
  max: Vec3
  velocity: Vec3
}>
type Face = Readonly<{ axis: 0 | 1 | 2; sign: -1 | 1; limit: number }>
export type AffineContact = Readonly<{ event: DomainContact; isInitialOverlap: boolean }>

const axes = [0, 1, 2] as const
const finite = (v: Vec3) => v.length === 3 && axes.every((i) => Number.isFinite(v[i]))
const windowValid = ({ from, to }: Window) =>
  Number.isFinite(from) && Number.isFinite(to) && from < to && Number.isFinite(to - from)

function solveSurface(
  identity: Identity,
  start: Vec3,
  velocity: Vec3,
  source: Window,
  surface: Surface
): AffineContact[] {
  if (
    surface.min.length !== 3 ||
    !Number.isFinite(surface.min[0]) ||
    !Number.isFinite(surface.min[2]) ||
    !(surface.min[1] === null || Number.isFinite(surface.min[1])) ||
    !finite(surface.max) ||
    !finite(surface.velocity) ||
    axes.some((axis) => surface.min[axis] !== null && surface.min[axis]! >= surface.max[axis])
  )
    throw Error('E_CONTACT_BOUNDS: invalid declared surface ' + surface.id)
  const relative: Vec3 = [
    velocity[0] - surface.velocity[0],
    velocity[1] - surface.velocity[1],
    velocity[2] - surface.velocity[2]
  ]
  if (!finite(relative)) throw Error('E_CONTACT_INPUT: non-finite relative velocity')
  // Prefer the top face on simultaneous entry; remaining ties have fixed geometric order.
  const faces: Face[] = [{ axis: 1, sign: 1, limit: surface.max[1] }]
  for (const axis of axes) {
    if (surface.min[axis] !== null) faces.push({ axis, sign: -1, limit: surface.min[axis]! })
    if (axis !== 1) faces.push({ axis, sign: 1, limit: surface.max[axis] })
  }
  let enter = -Infinity,
    exit = Infinity
  let nearest = faces[0]!,
    enterFace = nearest,
    exitFace = nearest,
    nearestGap = -Infinity
  for (const face of faces) {
    const gap = face.sign * (start[face.axis] - face.limit)
    const speed = face.sign * relative[face.axis]
    if (!Number.isFinite(gap)) throw Error('E_CONTACT_BOUNDS: unrepresentable gap ' + surface.id)
    if (gap > nearestGap) {
      nearest = face
      nearestGap = gap
    }
    if (speed === 0) {
      // A segment remaining exactly on any side never enters the open interior.
      if (gap >= 0) return []
      continue
    }
    const root = -gap / speed
    if (speed < 0 && root > enter) {
      enter = root
      enterFace = face
    }
    if (speed > 0 && root < exit) {
      exit = root
      exitFace = face
    }
  }
  if (!(enter < exit && exit > 0)) return []
  const duration = source.to - source.from
  const result: AffineContact[] = []
  function record(kind: 'enter' | 'exit', t: number, face: Face, initial: boolean) {
    if (!(t >= 0 && t < duration)) return
    const seconds = source.from + t
    if (
      !Number.isFinite(seconds) ||
      seconds >= source.to ||
      (t > 0 && seconds === source.from) ||
      (result.length && seconds <= result.at(-1)!.event.seconds)
    )
      throw Error('E_CONTACT_TIME: aliased affine crossing')
    const worldPoint: Vec3 = [...start]
    const worldNormal: Vec3 = [0, 0, 0]
    for (const axis of axes) worldPoint[axis] += t * velocity[axis]
    worldPoint[face.axis] = face.limit + t * surface.velocity[face.axis]
    worldNormal[face.axis] = face.sign
    if (!finite(worldPoint)) throw Error('E_CONTACT_INPUT: unrepresentable contact point')
    Object.freeze(worldPoint)
    Object.freeze(worldNormal)
    const relativeVelocity: Vec3 = [...relative]
    Object.freeze(relativeVelocity)
    result.push(
      Object.freeze({
        event: Object.freeze({
          ...identity,
          surfaceId: surface.id,
          kind,
          crossingIndex: 0,
          seconds,
          worldPoint,
          worldNormal,
          relativeVelocity
        }),
        isInitialOverlap: initial
      })
    )
  }
  if (nearestGap < 0) {
    if (surface.mode === 'blocking') throw Error('E_CONTACT_PENETRATION: source starts inside ' + surface.id)
    record('enter', 0, nearest, true)
  } else if (enter >= 0) {
    record('enter', enter, enterFace, false)
  }
  if (surface.mode === 'permeable') record('exit', exit, exitFace, false)
  return result
}

/** Exact slab crossings for one affine point and constant-translation bounded surfaces.
 * Rotations, piecewise/nonlinear paths and missing bounds are not inferred by this entry. */
export function prepareAffineContacts(input: {
  identity: Identity
  source: Window
  position: Vec3
  velocity: Vec3
  surfaces: readonly Surface[]
}) {
  const { subjectId, partId } = input.identity
  if (!subjectId || !partId || !windowValid(input.source) || !finite(input.position) || !finite(input.velocity))
    throw Error('E_CONTACT_INPUT: invalid point source')
  const ids = new Set<string>()
  const all: AffineContact[] = []
  for (const surface of input.surfaces) {
    if (!surface.id || ids.has(surface.id)) throw Error('E_CONTACT_INPUT: expected unique nonempty surface IDs')
    ids.add(surface.id)
    all.push(...solveSurface({ subjectId, partId }, input.position, input.velocity, input.source, surface))
  }
  all.sort(
    (a, b) =>
      a.event.seconds - b.event.seconds ||
      (a.event.surfaceId < b.event.surfaceId ? -1 : a.event.surfaceId > b.event.surfaceId ? 1 : 0)
  )
  const { from, to } = input.source
  return (window: Window): readonly AffineContact[] => {
    if (!windowValid(window) || window.from < from || window.to > to)
      throw Error('E_CONTACT_TIME: query scope exceeds prepared source')
    return all.filter(({ event }) => event.seconds >= window.from && event.seconds < window.to)
  }
}

/** Frictionless reflection, with normal restitution in the surface's frame. */
export function reflectContactVelocity(relative: Vec3, normal: Vec3, surfaceVelocity: Vec3, restitution: number): Vec3 {
  const length = Math.hypot(...normal)
  if (
    ![relative, normal, surfaceVelocity].every(finite) ||
    !Number.isFinite(length) ||
    length === 0 ||
    !Number.isFinite(restitution) ||
    restitution < 0 ||
    restitution > 1
  )
    throw Error('E_CONTACT_RESPONSE: invalid normal, motion or restitution')
  const n: Vec3 = [normal[0] / length, normal[1] / length, normal[2] / length]
  const projection = n[0] * relative[0] + n[1] * relative[1] + n[2] * relative[2]
  const axis = normal.findIndex((value, index) => value !== 0 && normal.every((other, i) => i === index || other === 0))
  const impulse = projection < 0 && axis < 0 ? (1 + restitution) * projection : 0
  // The tangent of an axis-aligned contact is already in independent
  // channels. Computing its normal as v - (1 + e) * v would round a
  // small, representable rebound out when 1 + e rounds back to 1.
  const result = surfaceVelocity.map(
    (surface, i) =>
      surface + (projection < 0 && i === axis ? -relative[i]! * restitution : relative[i]!) - impulse * n[i]!
  ) as Vec3
  if (!finite(result)) throw Error('E_CONTACT_RESPONSE: unrepresentable velocity')
  return result
}
