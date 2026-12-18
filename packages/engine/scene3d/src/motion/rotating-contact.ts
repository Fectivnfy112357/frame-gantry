import type { DomainContact, Vec3 } from '@framegantry/schema'
import { rigidPointVelocity } from '../character/rigid-attachment.ts'
import { prepareAffineContacts, type AffineContact } from './contact.ts'

type Span = Readonly<{ from: number; to: number }>
const tau = 2 * Math.PI

/** Certified shape class: a stationary world point and a rigid open-bottom
 * rectangle rotating about its fixed vertical pivot at a declared constant rate.
 * Each side reduces to a sinusoid, so its complete root set is enumerable. */
export function prepareRotatingFootprintContacts(input: {
  identity: Pick<DomainContact, 'subjectId' | 'partId' | 'surfaceId'>
  source: Span
  point: Vec3
  pivot: Vec3
  halfSize: readonly [number, number]
  level: number
  radiansPerSecond: number
  maxRoots: number
}) {
  const {
    source: { from, to },
    point,
    pivot,
    identity,
    radiansPerSecond: w,
    maxRoots,
    level
  } = input
  const [hx, hz] = input.halfSize
  if (
    ![from, to, ...point, ...pivot, hx, hz, level, w].every(Number.isFinite) ||
    !(to > from) ||
    !(hx > 0) ||
    !(hz > 0) ||
    !Number.isSafeInteger(maxRoots) ||
    maxRoots < 0 ||
    !identity.subjectId ||
    !identity.partId ||
    !identity.surfaceId
  )
    throw Error('E_CONTACT_MOTION: missing or invalid explicit rigid motion bounds')
  const duration = to - from
  const sweep = w * duration
  const dx = point[0] - pivot[0],
    dz = point[2] - pivot[2]
  const radius = Math.hypot(dx, dz)
  if (![duration, sweep, radius].every(Number.isFinite) || Math.abs(sweep / tau) >= Number.MAX_SAFE_INTEGER)
    throw Error('E_CONTACT_MOTION: unrepresentable source span')
  if (w === 0)
    return prepareAffineContacts({
      identity: { subjectId: identity.subjectId, partId: identity.partId },
      source: { from, to },
      position: point,
      velocity: [0, 0, 0],
      surfaces: [
        {
          id: identity.surfaceId,
          mode: 'permeable',
          min: [pivot[0] - hx, null, pivot[2] - hz],
          max: [pivot[0] + hx, level, pivot[2] + hz],
          velocity: [0, 0, 0]
        }
      ]
    })
  const phase = Math.atan2(dz, dx)
  type Root = { t: number; axis: 0 | 2; sign: 1 | -1 }
  const roots: Root[] = []
  const phaseAt = (t: number) => phase + w * t
  const local = (t: number) => {
    const a = phaseAt(t)
    return [radius * Math.cos(a), radius * Math.sin(a)] as const
  }
  if (point[1] < level && w !== 0 && radius > 0) {
    const end = phaseAt(duration)
    const lo = Math.min(phase, end),
      hi = Math.max(phase, end)
    for (const axis of [0, 2] as const) {
      for (const sign of [-1, 1] as const) {
        const ratio = (sign * (axis === 0 ? hx : hz)) / radius
        if (Math.abs(ratio) > 1) continue
        const a = Math.acos(ratio)
        const shift = axis === 2 ? Math.PI / 2 : 0
        // An isolated tangent does not change interior state. Its root still
        // matters at source start, where a boundary point has no adopted past.
        const branches = Math.abs(ratio) === 1 ? [shift + a] : [shift + a, shift - a]
        for (const base of branches) {
          const first = Math.ceil((lo - base) / tau),
            last = Math.floor((hi - base) / tau)
          if (last - first + 1 > maxRoots - roots.length)
            throw Error('E_CONTACT_MOTION_BUDGET: too many bounded crossings')
          for (let turn = first; turn <= last; turn++) {
            const t = (base + turn * tau - phase) / w
            if (t >= 0 && t < duration) roots.push({ t, axis, sign })
          }
        }
      }
    }
  }
  roots.sort((a, b) => a.t - b.t || a.axis - b.axis || a.sign - b.sign)
  const records: AffineContact[] = []
  const inside = (t: number) => {
    const [x, z] = local(t)
    return point[1] < level && (radius <= hx || Math.abs(x) < hx) && (radius <= hz || Math.abs(z) < hz)
  }
  const velocity = (p: Vec3): Vec3 =>
    rigidPointVelocity([0, 0, 0], [0, w, 0], [p[0] - pivot[0], p[1] - pivot[1], p[2] - pivot[2]])
  let crossingIndex = 0
  function record(kind: 'enter' | 'exit', t: number, worldPoint: Vec3, worldNormal: Vec3, initial: boolean) {
    const seconds = from + t
    if (seconds >= to || (t > 0 && seconds === from)) throw Error('E_CONTACT_TIME: aliased rotating crossing')
    const relativeVelocity = velocity(worldPoint).map((n) => (n === 0 ? 0 : -n)) as Vec3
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
  const initialInside = point[1] < level && Math.abs(dx) < hx && Math.abs(dz) < hz
  if (initialInside) {
    const topGap = level - point[1],
      xGap = hx - Math.abs(dx),
      zGap = hz - Math.abs(dz)
    if (topGap <= xGap && topGap <= zGap) record('enter', 0, [point[0], level, point[2]], [0, 1, 0], true)
    else if (xGap <= zGap) {
      const sign = dx < 0 ? -1 : 1
      record('enter', 0, [pivot[0] + sign * hx, point[1], point[2]], [sign, 0, 0], true)
    } else {
      const sign = dz < 0 ? -1 : 1
      record('enter', 0, [point[0], point[1], pivot[2] + sign * hz], [0, 0, sign], true)
    }
  }
  let prior = initialInside
  for (let i = 0; i < roots.length;) {
    const face = roots[i]!
    let j = i + 1
    while (roots[j]?.t === face.t) j++
    const next = roots[j]?.t ?? duration
    const mid = face.t + (next - face.t) / 2
    if (!(mid > face.t && mid < next)) throw Error('E_CONTACT_MOTION: unresolved crossing spacing')
    const after = inside(mid)
    if (after !== prior) {
      const a = w * face.t
      const c = Math.cos(a),
        s = Math.sin(a)
      const normal: Vec3 = face.axis === 0 ? [face.sign * c, 0, -face.sign * s] : [face.sign * s, 0, face.sign * c]
      record(after ? 'enter' : 'exit', face.t, [...point], normal, false)
    }
    prior = after
    i = j
  }
  return (window: Span): readonly AffineContact[] => {
    if (!(window.from >= from && window.to <= to && window.to > window.from))
      throw Error('E_CONTACT_TIME: outside rotating source')
    return records.filter(({ event }) => event.seconds >= window.from && event.seconds < window.to)
  }
}
