import { binary64Units, roundBinary64Ratio } from '@framegantry/det'
import type { DomainContact, Vec3 } from '@framegantry/schema'
import { waterContactProvenance } from './contact-replay.ts'
import { interpolateMotionPoint, preparePiecewiseTrajectory, type MotionPoint } from './piecewise-trajectory.ts'

/** 表面在采样时刻的刚体速度；点速度 = 平移速度 + 角速度叉乘点相对转心的位置。 */
export interface SurfaceMotion {
  origin: Vec3
  linearVelocity: Vec3
  angularVelocity: Vec3
}

/**
 * Exact gap numerators share one denominator. Classifying with the
 * represented inputs avoids rounding a shallow crossing back onto a key.
 */
function planeGap(point: MotionPoint, level: number, fpsUnits: bigint, liftUnits: bigint): bigint {
  return (binary64Units(point.position[1]) - binary64Units(level)) * fpsUnits - liftUnits * binary64Units(point.frame)
}

function crossingSeconds(a: MotionPoint, b: MotionPoint, gapA: bigint, gapB: bigint, fpsUnits: bigint): number {
  const frame = binary64Units(a.frame)
  const delta = gapA - gapB
  const numerator = frame * delta + (binary64Units(b.frame) - frame) * gapA
  return roundBinary64Ratio(numerator, delta * fpsUnits)
}

/** Greatest representable second strictly before a finite boundary. */
function previousSecond(value: number): number {
  if (value === 0) return -Number.MIN_VALUE
  const bits = new DataView(new ArrayBuffer(8))
  bits.setFloat64(0, value)
  bits.setBigUint64(0, bits.getBigUint64(0) + (value < 0 ? 1n : -1n))
  return bits.getFloat64(0)
}

/** Read-only adopted trajectory and its same-plane contact timeline. */
export interface WakeTrack {
  readonly fps: number
  readonly lastFrame: number
  readonly contacts: readonly DomainContact[]
  readonly initial?: { readonly contact: DomainContact; readonly position: Readonly<Vec3> }
  at(frame: number): Vec3
  planeHeightAt(frame: number): number
  relativeVelocity(point: Vec3, velocity: Vec3): Vec3
}

/** Piecewise world trajectory against a horizontal plane, optionally with constant translation.
 * `level` is the surface height at local source second zero. Tilt is unsupported. */
export function waterTrack(
  subjectId: string,
  partId: string,
  surfaceId: string,
  keys: MotionPoint[],
  level: number,
  fps: number,
  surfaceMotion?: SurfaceMotion
) {
  if (
    !subjectId ||
    !partId ||
    !surfaceId ||
    !Number.isFinite(level) ||
    !Number.isFinite(fps) ||
    fps <= 0 ||
    !Array.isArray(keys) ||
    keys.length < 2
  )
    throw new Error('E_WATER_TRACK: invalid track or clock')
  if (
    surfaceMotion &&
    ![surfaceMotion.origin, surfaceMotion.linearVelocity, surfaceMotion.angularVelocity].every(
      (v) => Array.isArray(v) && v.length === 3 && v.every(Number.isFinite)
    )
  )
    throw new Error('E_WATER_TRACK: invalid surface motion')
  if (surfaceMotion && (surfaceMotion.angularVelocity[0] !== 0 || surfaceMotion.angularVelocity[2] !== 0))
    throw new Error('E_WATER_SURFACE_MOTION: time-varying surface intersection is not supported')
  const motion = surfaceMotion && {
    origin: [...surfaceMotion.origin] as Vec3,
    linearVelocity: [...surfaceMotion.linearVelocity] as Vec3,
    angularVelocity: [...surfaceMotion.angularVelocity] as Vec3
  }
  const { points, secondsAtKeys, at, trajectoryAt, contactVelocity } = preparePiecewiseTrajectory(keys, fps)
  const fpsUnits = binary64Units(fps)
  const lift = motion?.linearVelocity[1] ?? 0
  const liftUnits = binary64Units(lift)
  const gaps = points.map((point) => planeGap(point, level, fpsUnits, liftUnits))
  // Sign of the nearest non-zero neighbour. A long surface plateau is a
  // single grazing interval, not one full scan from each of its keys.
  const earlier = new Array<bigint>(points.length).fill(0n)
  const later = new Array<bigint>(points.length).fill(0n)
  for (let i = 1; i < points.length; i++) earlier[i] = gaps[i - 1] || earlier[i - 1]!
  for (let i = points.length - 2; i >= 0; i--) later[i] = gaps[i + 1] || later[i + 1]!
  function planeHeightAt(frame: number): number {
    if (lift === 0) return level
    const units = binary64Units(level) * fpsUnits + liftUnits * binary64Units(frame)
    return roundBinary64Ratio(units, fpsUnits << 1074n)
  }
  function relativeVelocity(position: Vec3, subjectVelocity: Vec3): Vec3 {
    if (!motion) return [...subjectVelocity]
    const yawRate = motion.angularVelocity[1]
    const horizontal = (axis: 0 | 2, leverAxis: 0 | 2, rate: number) => {
      const subject = subjectVelocity[axis]
      const translation = motion.linearVelocity[axis]
      const point = position[leverAxis]
      const origin = motion.origin[leverAxis]
      if (rate === 0 || point === origin) return subject - translation
      if (!Number.isFinite(subject) || !Number.isFinite(point))
        throw new Error('E_TRAJECTORY_TIME: state is not representable')
      // Round once after subtracting both surface contributions. Even when
      // every intermediate is finite, a rounded sum can erase subject motion.
      const linearUnits = binary64Units(subject) - binary64Units(translation)
      const leverUnits = binary64Units(point) - binary64Units(origin)
      return roundBinary64Ratio((linearUnits << 1074n) - binary64Units(rate) * leverUnits, 1n << 2148n)
    }
    return [horizontal(0, 2, yawRate), subjectVelocity[1] - lift, horizontal(2, 0, -yawRate)]
  }
  const entries: DomainContact[] = []
  const contacts: DomainContact[] = []
  const keep = (event: DomainContact): DomainContact => {
    if (![event.seconds, ...event.worldPoint, ...event.relativeVelocity].every(Number.isFinite))
      throw new Error('E_TRAJECTORY_TIME: state is not representable')
    Object.freeze(event.worldPoint)
    Object.freeze(event.worldNormal)
    Object.freeze(event.relativeVelocity)
    return Object.freeze(event)
  }
  let crossingIndex = -1
  let initial: DomainContact | undefined
  const initialOverlap = gaps[0]! < 0n
  if (initialOverlap || (gaps[0] === 0n && gaps[1]! <= 0n)) {
    crossingIndex = 0
    const first = points[0]!
    const worldPoint: Vec3 = [first.position[0], planeHeightAt(first.frame), first.position[2]]
    const velocity = contactVelocity(1)
    initial = keep({
      subjectId,
      partId,
      surfaceId,
      kind: initialOverlap || gaps[1]! < 0n ? 'enter' : 'persist',
      seconds: first.frame / fps,
      worldPoint,
      worldNormal: [0, 1, 0],
      relativeVelocity: relativeVelocity(worldPoint, velocity),
      crossingIndex
    })
    contacts.push(initial)
    if (initial.kind === 'enter') entries.push(initial)
  }
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1]!,
      b = points[i]!
    const ga = gaps[i - 1]!,
      gb = gaps[i]!
    const tangentStart = initial?.kind === 'persist' && contacts.at(-1) === initial
    const entering = (ga > 0n && gb <= 0n) || (tangentStart && ga === 0n && gb < 0n)
    const leaving = ga <= 0n && gb > 0n
    if ((i === 1 && ga === 0n && gb > 0n) || (leaving && tangentStart)) continue
    if (!entering && !leaving) continue
    // A final zero, or an ending plateau, has no observed right-side
    // entry. It belongs to a continued trajectory, not this half-open source.
    if (entering && gb === 0n && later[i]! >= 0n) continue
    if (leaving && ga === 0n && earlier[i - 1]! > 0n) continue
    if (entering) crossingIndex++
    const fraction = roundBinary64Ratio(ga, ga - gb)
    // Contact geometry uses the local root, never rounded absolute seconds.
    const worldPoint = interpolateMotionPoint(a.position, b.position, fraction)
    const ya = binary64Units(a.position[1])
    const delta = ga - gb
    worldPoint[1] =
      lift === 0 ? level : roundBinary64Ratio(ya * delta + (binary64Units(b.position[1]) - ya) * ga, delta << 1074n)
    // A key at a crossing owns its right-side entering derivative.
    const right = gb === 0n && entering && (gaps[i + 1] ?? 0n) < 0n ? i + 1 : i
    const velocity = contactVelocity(right)
    const rounded = crossingSeconds(a, b, ga, gb, fpsUnits)
    const end = secondsAtKeys[i]!
    // The exact root is interior. Serialize to the closest in-window
    // binary64 second if round-to-nearest would assign it to the next span.
    // Seconds cannot always distinguish it from the left key; position and
    // velocity still come from the actual root and the active segment.
    const seconds = ga !== 0n && gb !== 0n && rounded === end ? previousSecond(end) : rounded
    const event = keep({
      subjectId,
      partId,
      surfaceId,
      kind: entering ? 'enter' : 'exit',
      seconds,
      worldPoint,
      worldNormal: [0, 1, 0],
      relativeVelocity: relativeVelocity(worldPoint, velocity),
      crossingIndex
    })
    contacts.push(event)
    if (entering) entries.push(event)
  }
  function eventsIn(fromSeconds: number, toSeconds: number): DomainContact[] {
    if (!Number.isFinite(fromSeconds) || !Number.isFinite(toSeconds) || toSeconds < fromSeconds)
      throw new Error('E_WATER_WINDOW')
    return contacts.filter((event) => event.seconds >= fromSeconds && event.seconds < toSeconds)
  }
  // 完整输入直接作为版本，不用有碰撞风险的短哈希；scope 由调用方提供稳定实例身份。
  const trackInput = JSON.stringify([
    'water-track-v5',
    subjectId,
    partId,
    surfaceId,
    points,
    level,
    fps,
    motion ?? null
  ])
  const { contactSource, bindContactSource } = waterContactProvenance(
    trackInput,
    contacts,
    initialOverlap ? initial : undefined
  )
  const surfaceTimeline: WakeTrack = Object.freeze({
    fps,
    lastFrame: points.at(-1)!.frame,
    contacts: Object.freeze(contacts),
    ...(initial
      ? { initial: Object.freeze({ contact: initial, position: Object.freeze([...points[0]!.position] as Vec3) }) }
      : {}),
    at,
    planeHeightAt,
    relativeVelocity
  })
  Object.freeze(entries)
  return { at, trajectoryAt, entries, eventsIn, contactSource, bindContactSource, surfaceTimeline }
}
