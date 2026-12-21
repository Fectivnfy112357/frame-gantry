import { binary64Units } from '@framegantry/det'
import type { DomainContact, Vec3 } from '@framegantry/schema'
import { rigidPointVelocity } from '../character/rigid-attachment.ts'
import { prepareAffineContacts, type AffineContact } from './contact.ts'

type Span = Readonly<{ from: number; to: number }>
const tau = 2 * Math.PI

function exactRecord(value: unknown, keys: readonly string[]): boolean {
  if (value === null || typeof value !== 'object') return false
  const prototype = Object.getPrototypeOf(value)
  if (prototype !== null && prototype !== Object.prototype) return false
  const own = Reflect.ownKeys(value)
  return (
    own.length === keys.length &&
    keys.every((key) => {
      const descriptor = Object.getOwnPropertyDescriptor(value, key)
      return descriptor !== undefined && 'value' in descriptor && descriptor.enumerable
    })
  )
}

function finiteTuple(value: unknown, length: number): boolean {
  if (!Array.isArray(value) || value.length !== length || Reflect.ownKeys(value).length !== length + 1) return false
  for (let i = 0; i < length; i++) {
    const descriptor = Object.getOwnPropertyDescriptor(value, String(i))
    if (!descriptor || !('value' in descriptor) || !Number.isFinite(descriptor.value)) return false
  }
  return true
}

const spanKeys = ['from', 'to'] as const
const identityKeys = ['subjectId', 'partId', 'surfaceId'] as const
const validId = (value: unknown) => typeof value === 'string' && value.trim().length > 0

/** Certified shape class: a stationary world point and a rigid open-bottom
 * rectangle rotating about its fixed vertical pivot at a declared constant rate.
 * Each side reduces to a sinusoid, so its complete root set is enumerable. */
export function prepareRotatingFootprintContacts(
  input: {
    identity: Pick<DomainContact, 'subjectId' | 'partId' | 'surfaceId'>
    source: Span
    point: Vec3
    pivot: Vec3
    halfSize: readonly [number, number]
    level: number
    radiansPerSecond: number
    maxRoots: number
  },
  initialYaw = 0
) {
  if (
    !exactRecord(input, [
      'identity',
      'source',
      'point',
      'pivot',
      'halfSize',
      'level',
      'radiansPerSecond',
      'maxRoots'
    ]) ||
    !exactRecord(input.identity, identityKeys) ||
    !exactRecord(input.source, spanKeys) ||
    !finiteTuple(input.point, 3) ||
    !finiteTuple(input.pivot, 3) ||
    !finiteTuple(input.halfSize, 2)
  )
    throw Error('E_CONTACT_MOTION: unsupported input shape; requires fixed-Y stationary-point motion')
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
    ![from, to, ...point, ...pivot, hx, hz, level, w, initialYaw].every(Number.isFinite) ||
    !(to > from) ||
    !(hx > 0) ||
    !(hz > 0) ||
    !Number.isSafeInteger(maxRoots) ||
    maxRoots < 0 ||
    !validId(identity.subjectId) ||
    !validId(identity.partId) ||
    !validId(identity.surfaceId)
  )
    throw Error('E_CONTACT_MOTION: missing or invalid explicit rigid motion bounds')
  const { subjectId, partId, surfaceId } = identity
  const duration = to - from
  const sweep = w * duration
  const worldX = point[0] - pivot[0],
    worldZ = point[2] - pivot[2]
  const c0 = Math.cos(initialYaw),
    s0 = Math.sin(initialYaw)
  const dx = c0 * worldX - s0 * worldZ,
    dz = s0 * worldX + c0 * worldZ
  const radius = Math.hypot(worldX, worldZ)
  if (![duration, sweep, radius].every(Number.isFinite) || Math.abs(sweep / tau) >= Number.MAX_SAFE_INTEGER)
    throw Error('E_CONTACT_MOTION: unrepresentable source span')
  if (w === 0 && initialYaw === 0)
    return bindWindow(
      prepareAffineContacts({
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
    )
  // In binary64 units these squared lengths are exact integers. A circle
  // reaching the rectangle diagonal can only touch corners, not its open
  // interior; computing two inverse-trig roots there can manufacture a gap.
  const localX = binary64Units(point[0]) - binary64Units(pivot[0])
  const localZ = binary64Units(point[2]) - binary64Units(pivot[2])
  const boundX = binary64Units(hx)
  const boundZ = binary64Units(hz)
  if (localX * localX + localZ * localZ >= boundX * boundX + boundZ * boundZ) return bindWindow(() => [])
  const phase = Math.atan2(worldZ, worldX) + initialYaw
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
        // Author coordinates decide the exact left fence. Inverting acos at
        // that same fence can put its root on either side by one ulp.
        const startOnFace = (axis === 0 ? dx : dz) === sign * (axis === 0 ? hx : hz)
        const initialBranch = branches.length === 1 || (axis === 0 ? dz >= 0 : dx <= 0) ? 0 : 1
        for (const [index, base] of branches.entries()) {
          const starts = startOnFace && index === initialBranch
          const initialTurn = starts ? Math.round((phase - base) / tau) : undefined
          if (starts) {
            if (roots.length >= maxRoots) throw Error('E_CONTACT_MOTION_BUDGET: too many bounded crossings')
            roots.push({ t: 0, axis, sign })
          }
          const first = Math.ceil((lo - base) / tau),
            last = Math.floor((hi - base) / tau)
          const replaces = initialTurn !== undefined && initialTurn >= first && initialTurn <= last ? 1 : 0
          if (last - first + 1 - replaces > maxRoots - roots.length)
            throw Error('E_CONTACT_MOTION_BUDGET: too many bounded crossings')
          for (let turn = first; turn <= last; turn++) {
            if (turn === initialTurn) continue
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
    if (seconds >= to || (t > 0 && seconds === from) || (records.length && seconds <= records.at(-1)!.event.seconds))
      throw Error('E_CONTACT_TIME: aliased rotating crossing')
    const relativeVelocity = velocity(worldPoint).map((n) => (n === 0 ? 0 : -n)) as Vec3
    if (![...worldPoint, ...worldNormal, ...relativeVelocity].every(Number.isFinite))
      throw Error('E_CONTACT_MOTION: unrepresentable crossing receipt')
    records.push(
      Object.freeze({
        event: Object.freeze({
          subjectId,
          partId,
          surfaceId,
          kind,
          seconds,
          worldPoint: Object.freeze(worldPoint) as Vec3,
          worldNormal: Object.freeze(worldNormal.map((n) => (n === 0 ? 0 : n))) as Vec3,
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
      // Match affine slab tie order at the same source pose.
      const sign = dx <= 0 ? -1 : 1
      record(
        'enter',
        0,
        [pivot[0] + c0 * sign * hx + s0 * dz, point[1], pivot[2] - s0 * sign * hx + c0 * dz],
        [sign * c0, 0, -sign * s0],
        true
      )
    } else {
      const sign = dz <= 0 ? -1 : 1
      record(
        'enter',
        0,
        [pivot[0] + c0 * dx + s0 * sign * hz, point[1], pivot[2] - s0 * dx + c0 * sign * hz],
        [sign * s0, 0, sign * c0],
        true
      )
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
      const a = initialYaw + w * face.t
      const c = Math.cos(a),
        s = Math.sin(a)
      const normal: Vec3 = face.axis === 0 ? [face.sign * c, 0, -face.sign * s] : [face.sign * s, 0, face.sign * c]
      record(after ? 'enter' : 'exit', face.t, [...point], normal, false)
    }
    prior = after
    i = j
  }
  return bindWindow((window) =>
    records.filter(({ event }) => event.seconds >= window.from && event.seconds < window.to)
  )

  function bindWindow(read: (window: Span) => readonly AffineContact[]) {
    return (window: Span): readonly AffineContact[] => {
      if (!exactRecord(window, spanKeys) || !(window.from >= from && window.to <= to && window.to > window.from))
        throw Error('E_CONTACT_TIME: invalid window or outside rotating source')
      return read(window)
    }
  }
}
