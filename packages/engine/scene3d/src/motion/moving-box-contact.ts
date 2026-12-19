import type * as Three from 'three'
import { binary64Units } from '@framegantry/det'
import type { DomainContact, Vec3 } from '@framegantry/schema'
import { rigidPointVelocity, type RigidFrame } from '../character/rigid-attachment.ts'
import { prepareAffineContacts, type AffineContact } from './contact.ts'

type Span = Readonly<{ from: number; to: number }>
type Axis = 0 | 1 | 2
type Face = { axis: Axis; sign: -1 | 1; value: number }
const axes = [0, 1, 2] as const
const tau = 2 * Math.PI
const zero: Vec3 = [0, 0, 0]

/** A rigid authored box and a stationary witness. A single world-axis
 * rotation reduces each local box face to one sine/cosine equation. */
export function prepareMovingBoxContact(
  T: typeof Three,
  input: {
    identity: Pick<DomainContact, 'surfaceId' | 'subjectId' | 'partId'>
    source: Span
    point: Vec3
    min: Vec3
    max: Vec3
    frameAt(seconds: number): RigidFrame
    motion: { kind: 'translate' } | { kind: 'rotate'; axis: Axis; rate: number }
    maxRoots: number
    verify(): void
  }
) {
  const { identity, source, min, max, frameAt, motion, maxRoots, verify } = input
  const { from, to } = source
  const point = [...input.point] as Vec3
  const name = identity.surfaceId
  const fail = (detail: string): never => {
    throw Error('E_CONTACT_MOTION: ' + name + ': ' + detail)
  }
  const duration = to - from
  if (
    ![name, identity.subjectId, identity.partId].every((id) => typeof id === 'string' && id.length > 0) ||
    ![from, to, duration, ...point, ...min, ...max].every(Number.isFinite) ||
    point.length !== 3 ||
    !(duration > 0) ||
    axes.some((axis) => !(min[axis] < max[axis])) ||
    !Number.isSafeInteger(maxRoots) ||
    maxRoots < 0
  )
    fail('invalid source, box or isolation limits')
  verify()
  const first = frameAt(from)
  function publish(read: (span: Span) => readonly AffineContact[]) {
    return (span: Span): readonly AffineContact[] => {
      verify()
      if (![span.from, span.to].every(Number.isFinite) || span.from < from || span.to > to || !(span.from < span.to))
        throw Error('E_CONTACT_TIME: window outside prepared moving box source ' + name)
      return read(span)
    }
  }
  if (motion.kind === 'translate') {
    const rows = prepareAffineContacts({
      identity,
      source,
      position: point,
      velocity: zero,
      surfaces: [
        {
          id: name,
          mode: 'permeable',
          velocity: first.worldVelocity,
          min: min.map((v, i) => v + first.position[i]!) as Vec3,
          max: max.map((v, i) => v + first.position[i]!) as Vec3
        }
      ]
    })(source)
    if (rows.filter(({ isInitialOverlap }) => !isInitialOverlap).length > maxRoots)
      throw Error('E_CONTACT_MOTION_BUDGET: too many moving box roots ' + name)
    return publish((span) => rows.filter(({ event }) => event.seconds >= span.from && event.seconds < span.to))
  }

  const { axis, rate } = motion
  const u = ((axis + 1) % 3) as Axis,
    v = ((axis + 2) % 3) as Axis
  const q = (frame: RigidFrame) => new T.Quaternion(...frame.quaternion)
  const localVector = (frame: RigidFrame) =>
    new T.Vector3(...point).sub(new T.Vector3(...frame.position)).applyQuaternion(q(frame).invert())
  const d = point.map((p, i) => p - first.position[i]!) as Vec3
  // Work in absolute phase: using the mounted pose to invert the source
  // endpoint first would lose the sign or turn count near a root.
  const phase = rate * from,
    end = rate * to
  const radius = Math.hypot(d[u], d[v])
  const [lo, hi] = phase <= end ? [phase, end] : [end, phase]
  if (
    ![phase, end, radius, ...d].every(Number.isFinite) ||
    Math.abs(hi / tau) >= Number.MAX_SAFE_INTEGER ||
    Math.abs(lo / tau) >= Number.MAX_SAFE_INTEGER ||
    phase === end
  )
    fail('unrepresentable rotating source span')
  const exactOffset = d.map((_, i) => binary64Units(point[i]!) - binary64Units(first.position[i]!))
  const fixed = exactOffset[axis]!
  if (fixed <= binary64Units(min[axis]) || fixed >= binary64Units(max[axis])) return publish(() => [])

  const scale = Math.max(radius, ...min.map(Math.abs), ...max.map(Math.abs))
  // Guard the rounded component, trig phase and subtraction rather than
  // assigning an event to a numerically unresolved tangent/corner.
  const gapError = 96 * Number.EPSILON * scale
  const phaseError = 96 * Number.EPSILON * Math.max(1, Math.abs(lo), Math.abs(hi))
  const faces: Face[] = [
    { axis: 1, sign: 1, value: max[1] },
    ...axes.flatMap((a): Face[] =>
      a === 1
        ? [{ axis: a, sign: -1, value: min[a] }]
        : [
            { axis: a, sign: -1, value: min[a] },
            { axis: a, sign: 1, value: max[a] }
          ]
    )
  ]
  const squaredRadius = exactOffset[u]! * exactOffset[u]! + exactOffset[v]! * exactOffset[v]!
  const tangent = new Set<Face>()
  if (squaredRadius !== 0n) {
    for (const face of faces) {
      const line = binary64Units(face.value)
      if (face.axis === axis || line * line !== squaredRadius) continue
      // Exact equality, not proximity: the supporting face is touched at
      // an isolated extremum without changing its open-side state.
      if (face.sign * face.value < 0) return publish(() => [])
      tangent.add(face)
    }
  } else if (faces.some((face) => exactOffset[face.axis] === binary64Units(face.value))) {
    return publish(() => [])
  }
  const exactlyAtStart = new Set(
    from === 0 ? faces.filter((face) => exactOffset[face.axis] === binary64Units(face.value)) : []
  )
  const startCap = new Set<Face>()
  const records: AffineContact[] = []
  let crossingIndex = 0
  function record(seconds: number, face: Face, kind: DomainContact['kind'], initial: boolean) {
    if (!(seconds >= from && seconds < to) || (records.length > 0 && seconds <= records.at(-1)!.event.seconds))
      throw Error('E_CONTACT_TIME: aliased moving box intersection ' + name)
    const frame = frameAt(seconds)
    const local = localVector(frame)
    if (!initial && Math.abs(local.getComponent(face.axis) - face.value) > gapError * 4 + radius * phaseError * 4)
      fail('isolated root disagrees with adopted rigid transform')
    local.setComponent(face.axis, face.value)
    const worldPoint: Vec3 = local
      .applyQuaternion(q(frame))
      .add(new T.Vector3(...frame.position))
      .toArray()
    const worldNormal: Vec3 = new T.Vector3().setComponent(face.axis, face.sign).applyQuaternion(q(frame)).toArray()
    const angularOffset = worldPoint.map((p, i) => p - frame.position[i]!) as Vec3
    const relativeVelocity = rigidPointVelocity(frame.worldVelocity, frame.worldAngularVelocity, angularOffset).map(
      (n) => (n === 0 ? 0 : -n)
    ) as Vec3
    if (![...worldPoint, ...worldNormal, ...relativeVelocity].every(Number.isFinite))
      fail('unrepresentable contact sample')
    if (!initial) {
      const normalSpeed = worldNormal.reduce((sum, n, i) => sum + n * relativeVelocity[i]!, 0)
      if (!(kind === 'enter' ? normalSpeed < 0 : normalSpeed > 0)) fail('root has no certified approach or departure')
    }
    records.push(
      Object.freeze({
        event: Object.freeze({
          ...identity,
          kind,
          seconds,
          worldPoint: Object.freeze(worldPoint) as Vec3,
          worldNormal: Object.freeze(worldNormal) as Vec3,
          relativeVelocity: Object.freeze(relativeVelocity) as Vec3,
          crossingIndex
        }),
        isInitialOverlap: initial
      })
    )
    if (kind === 'exit') crossingIndex++
  }
  const regions = (seconds: number) => {
    const local = localVector(frameAt(seconds))
    let maxGap = -Infinity
    let nearest = faces[0]!
    for (const face of faces) {
      if (tangent.has(face) && seconds !== from) continue
      const gap = face.sign * (local.getComponent(face.axis) - face.value)
      if (gap > maxGap) {
        maxGap = gap
        nearest = face
      }
    }
    if (!Number.isFinite(maxGap) || Math.abs(maxGap) <= gapError + radius * phaseError)
      fail('cannot distinguish a boundary/touch in the represented source')
    return { inside: maxGap < 0, nearest }
  }
  type Root = { seconds: number; face: Face; errorSeconds: number }
  const roots: Root[] = []
  if (radius > 0) {
    for (const face of faces) {
      if (face.axis === axis || tangent.has(face)) continue
      // d_u cos(θ)+d_v sin(θ), or d_v cos(θ)-d_u sin(θ).
      const bearing = face.axis === u ? Math.atan2(d[v], d[u]) : Math.atan2(-d[u], d[v])
      if (Math.abs(face.value) > radius + gapError) continue
      if (Math.abs(Math.abs(face.value) - radius) <= gapError)
        fail('tangent face falls within the unresolved root guard')
      const ratio = face.value / radius
      const ac = Math.acos(ratio)
      const precision = phaseError + gapError / radius / Math.sqrt(1 - ratio * ratio)
      const errorSeconds = precision / Math.abs(rate)
      if (!(precision < tau / 2) || !Number.isFinite(errorSeconds)) fail('phase cannot resolve neighboring turns')
      for (const branch of [bearing - ac, bearing + ac]) {
        const kFrom = Math.ceil((lo - branch - precision) / tau)
        const kTo = Math.floor((hi - branch + precision) / tau)
        if (!Number.isSafeInteger(kFrom) || !Number.isSafeInteger(kTo) || kTo === Number.MAX_SAFE_INTEGER)
          fail('unrepresentable root turn index')
        if (kTo - kFrom + 1 > maxRoots - roots.length)
          throw Error('E_CONTACT_MOTION_BUDGET: too many moving box roots ' + name)
        for (let k = kFrom; k <= kTo; k++) {
          const theta = branch + k * tau
          const seconds = theta / rate
          const nearStart = Math.abs(theta - phase) <= precision
          const nearEnd = Math.abs(theta - end) <= precision
          if (nearStart || nearEnd) {
            // Only the exact zero-angle left fence has a proof independent
            // of rounded trig. Agreement of two rounded right-fence
            // evaluations cannot exclude a strictly interior root.
            if (nearStart && !nearEnd && exactlyAtStart.has(face) && !startCap.has(face)) {
              startCap.add(face)
              continue
            }
            fail('root lies within unresolved source boundary guard')
          }
          if (!(seconds > from && seconds < to)) fail('unrepresentable root')
          roots.push({ seconds, face, errorSeconds })
        }
      }
    }
  }
  roots.sort((a, b) => a.seconds - b.seconds)
  let prior: boolean
  if (exactlyAtStart.size) {
    prior = true
    let entering: Face | undefined
    for (const face of faces) {
      const units = exactOffset[face.axis]! - binary64Units(face.value)
      if (!exactlyAtStart.has(face)) {
        if ((face.sign === 1 ? units : -units) > 0n) prior = false
        continue
      }
      const slope = face.axis === u ? exactOffset[v]! : face.axis === v ? -exactOffset[u]! : 0n
      if (slope === 0n) {
        if (!tangent.has(face)) fail('left fence lacks an isolated derivative')
        // An interior-side tangent remains inside on both sides: no
        // crossing of this face and no initial overlap on the boundary.
      } else if (slope > 0n === face.sign * rate > 0) {
        prior = false
      } else {
        if (!startCap.has(face)) fail('left fence does not match an isolated analytic root')
        entering ??= face
      }
    }
    if (prior && entering) record(from, entering, 'enter', false)
  } else {
    const initial = regions(from)
    prior = initial.inside
    if (prior) record(from, initial.nearest, 'enter', true)
  }
  for (const [i, root] of roots.entries()) {
    const next = roots[i + 1]
    const right = next?.seconds ?? to
    const mid = root.seconds + (right - root.seconds) * 0.5
    if (!(mid > root.seconds + root.errorSeconds && mid < right - (next?.errorSeconds ?? 0)))
      fail('unresolved root order or simultaneous faces')
    const after = regions(mid).inside
    if (after !== prior) record(root.seconds, root.face, after ? 'enter' : 'exit', false)
    prior = after
  }
  return publish((span) => records.filter(({ event }) => event.seconds >= span.from && event.seconds < span.to))
}
