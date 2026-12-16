import type { DomainContact, RootSample } from '@framegantry/schema'
import type { Vec3 } from './model-doc.ts'

/** 按身份而不是宿主地区设置给同刻事件稳定排序。 */
export function compareDomainContacts(a: DomainContact, b: DomainContact): number {
  const text = (x: string, y: string) => (x < y ? -1 : x > y ? 1 : 0)
  return (
    a.seconds - b.seconds ||
    text(a.subjectId, b.subjectId) ||
    text(a.partId, b.partId) ||
    text(a.surfaceId, b.surfaceId) ||
    text(a.kind, b.kind) ||
    a.crossingIndex - b.crossingIndex
  )
}

export interface MotionPoint {
  frame: number
  position: Vec3
}

/** 表面在采样时刻的刚体速度；点速度 = 平移速度 + 角速度叉乘点相对转心的位置。 */
export interface SurfaceMotion {
  origin: Vec3
  linearVelocity: Vec3
  angularVelocity: Vec3
}

export interface WakeSample {
  contact: DomainContact
  emissionIndex: number
  seconds: number
  worldPoint: Vec3
  relativeVelocity: Vec3
}

function interpolateMotionPoint(a: Vec3, b: Vec3, t: number): Vec3 {
  return a.map((value, i) => {
    const end = b[i]!
    const delta = end - value
    return Number.isFinite(delta) ? value + delta * t : (1 - t) * value + t * end
  }) as Vec3
}

function planeCrossingFraction(a: number, b: number, level: number): number {
  if (a === level) return 0
  if (b === level) return 1
  const span = b - a
  if (Number.isFinite(span)) return (level - a) / span
  const scale = Math.max(Math.abs(a), Math.abs(b))
  return (level / scale - a / scale) / (b / scale - a / scale)
}

// A finite binary64 value is an integer multiple of 2^-1074. Keeping
// those bits until the final clock conversion prevents double-rounding a root
// across a half-open window, without snapping its actual neighbouring hits.
const contactNumberBits = new DataView(new ArrayBuffer(8))
function binary64Units(value: number): bigint {
  contactNumberBits.setFloat64(0, value)
  const bits = contactNumberBits.getBigUint64(0)
  const exponent = Number((bits >> 52n) & 2047n)
  const tail = bits & ((1n << 52n) - 1n)
  const units = exponent === 0 ? tail : (tail | (1n << 52n)) << BigInt(exponent - 1)
  return bits >> 63n ? -units : units
}

function roundBinary64Ratio(numerator: bigint, denominator: bigint): number {
  if (numerator === 0n) return 0
  const negative = numerator < 0n !== denominator < 0n
  let n = numerator < 0n ? -numerator : numerator
  let d = denominator < 0n ? -denominator : denominator
  let exponent = n.toString(2).length - d.toString(2).length
  if (exponent < 0 ? n << BigInt(-exponent) < d : n < d << BigInt(exponent)) exponent--
  // Round the significand once, in units of the smallest representable bit.
  const quantum = Math.max(-1074, exponent - 52)
  if (quantum < 0) n <<= BigInt(-quantum)
  else d <<= BigInt(quantum)
  let result = n / d
  const doubledRemainder = (n % d) * 2n
  if (doubledRemainder > d || (doubledRemainder === d && result & 1n)) result++
  return (negative ? -Number(result) : Number(result)) * 2 ** quantum
}

function crossingSeconds(a: MotionPoint, b: MotionPoint, level: number, fps: number): number {
  if (a.position[1] === level) return a.frame / fps
  if (b.position[1] === level) return b.frame / fps
  const frame = binary64Units(a.frame)
  const height = binary64Units(a.position[1])
  const rise = binary64Units(b.position[1]) - height
  const numerator = frame * rise + (binary64Units(b.frame) - frame) * (binary64Units(level) - height)
  return roundBinary64Ratio(numerator, rise * binary64Units(fps))
}

function segmentVelocity(a: MotionPoint, b: MotionPoint, fps: number): Vec3 {
  const frameSpan = b.frame - a.frame
  const minNormal = 2 ** -1022
  const velocity = a.position.map((start, i) => {
    const end = b.position[i]!
    if (end === start) return 0
    const weightedDelta = (end - start) * fps
    const result = weightedDelta / frameSpan
    if (
      Number.isFinite(frameSpan) &&
      Number.isFinite(weightedDelta) &&
      Number.isFinite(result) &&
      Math.abs(weightedDelta) >= minNormal &&
      Math.abs(result) >= minNormal
    )
      return result
    // Avoid overflow or early underflow in the numerator and frame span.
    // The units in Δposition × fps / Δframe leave one 2^-1074 factor.
    return roundBinary64Ratio(
      (binary64Units(end) - binary64Units(start)) * binary64Units(fps),
      (binary64Units(b.frame) - binary64Units(a.frame)) << 1074n
    )
  }) as Vec3
  if (!velocity.every(Number.isFinite)) throw new Error('E_TRAJECTORY_TIME: state is not representable')
  return velocity
}

function secondsSegment(start: number, end: number) {
  if (!Number.isFinite(start) || !Number.isFinite(end))
    throw new Error('E_TRAJECTORY_TIME: key seconds are not representable')
  if (!(end > start)) throw new Error('E_TRAJECTORY_TIME: adjacent keys lose precision')
  // Opposite finite endpoints can have an infinite difference.
  const scale = Number.isFinite(end - start) ? 1 : 0.5
  return { scale, span: end * scale - start * scale }
}

export interface WaterContactSource {
  readonly version: string
  isInitialOverlap(event: DomainContact): boolean
}

const waterSourceScopes = new WeakMap<WaterContactSource, { scope: string; version: string }>()

const eventKey = (event: DomainContact) =>
  JSON.stringify([event.subjectId, event.partId, event.surfaceId, event.kind, event.crossingIndex])
const eventValue = (event: DomainContact) =>
  JSON.stringify([event.seconds, event.worldPoint, event.worldNormal, event.relativeVelocity])

/** Same owning instance and crossing is one fact, not another splash or wave on retry. */
export function waterEventLedger() {
  const accepted = new Map<string, { version: string; value: string }>()
  return {
    admit(source: WaterContactSource, contact: DomainContact, wake?: WakeSample) {
      const origin = waterSourceScopes.get(source)
      if (!origin) throw new Error('E_WATER_EVENT_ORIGIN: missing bound source')
      const initial = source.isInitialOverlap(contact)
      const key = JSON.stringify([origin.scope, eventKey(contact), wake?.emissionIndex ?? 0])
      const value = JSON.stringify([
        eventValue(contact),
        wake ? [wake.seconds, wake.worldPoint, wake.relativeVelocity] : null
      ])
      const previous = accepted.get(key)
      if (previous && (previous.version !== origin.version || previous.value !== value))
        throw new Error('E_WATER_EVENT_CONFLICT: incompatible candidates for the same event identity')
      if (!previous) accepted.set(key, { version: origin.version, value })
      return { scope: origin.scope, initial, duplicate: previous !== undefined }
    }
  }
}

export function compareWaterEmissions(
  a: { seconds: number; contact: DomainContact; scope: string; emissionIndex: number },
  b: { seconds: number; contact: DomainContact; scope: string; emissionIndex: number }
): number {
  return (
    a.seconds - b.seconds ||
    compareDomainContacts(a.contact, b.contact) ||
    (a.scope < b.scope ? -1 : a.scope > b.scope ? 1 : 0) ||
    a.emissionIndex - b.emissionIndex
  )
}

/** Internal source validation shared by analytic and piecewise horizontal-plane producers. */
export function waterContactProvenance(
  trackInput: string,
  contacts: readonly DomainContact[],
  initial?: DomainContact
) {
  const byKey = new Map(contacts.map((event) => [eventKey(event), event]))
  function contactSource(scope: string) {
    if (typeof scope !== 'string' || !scope) throw new Error('E_WATER_EVENT_ORIGIN: missing source scope')
    return bindContactSource(scope, JSON.stringify([scope, trackInput]))
  }
  function bindContactSource(scope: string, version: string) {
    if (typeof scope !== 'string' || !scope || version !== JSON.stringify([scope, trackInput]))
      throw new Error('E_WATER_EVENT_ORIGIN: missing or stale source version')
    const source = Object.freeze({
      version,
      isInitialOverlap(event: DomainContact): boolean {
        if (!event || typeof event !== 'object') throw new Error('E_WATER_EVENT_ORIGIN: missing event')
        const found = byKey.get(eventKey(event))
        if (!found || eventValue(found) !== eventValue(event))
          throw new Error('E_WATER_EVENT_ORIGIN: event not found in source version')
        return initial !== undefined && eventKey(found) === eventKey(initial)
      }
    })
    waterSourceScopes.set(source, { scope, version })
    return source
  }
  return { contactSource, bindContactSource }
}

/** 静态水平面的有序轨迹与接触；运动表面求交由运动领域的后续查询实现。 */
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
  // 本入口只求交不变的水平面；会改变平面位置或法线的运动必须由时变表面求交。
  if (
    surfaceMotion &&
    (surfaceMotion.linearVelocity[1] !== 0 ||
      surfaceMotion.angularVelocity[0] !== 0 ||
      surfaceMotion.angularVelocity[2] !== 0)
  )
    throw new Error('E_WATER_SURFACE_MOTION: time-varying surface intersection is not supported')
  const motion = surfaceMotion && {
    origin: [...surfaceMotion.origin] as Vec3,
    linearVelocity: [...surfaceMotion.linearVelocity] as Vec3,
    angularVelocity: [...surfaceMotion.angularVelocity] as Vec3
  }
  const points = keys.map(({ frame, position }, i) => {
    if (
      !Number.isFinite(frame) ||
      Math.abs(frame) > Number.MAX_SAFE_INTEGER ||
      (i && keys[i - 1]!.frame >= frame) ||
      !Array.isArray(position) ||
      position.length !== 3 ||
      !position.every(Number.isFinite)
    )
      throw new Error('E_WATER_TRACK: invalid key ' + i)
    return { frame, position: [...position] as Vec3 }
  })
  function at(frame: number): Vec3 {
    if (!Number.isFinite(frame)) throw new Error('E_WATER_TRACK: invalid frame')
    let next = 0,
      end = points.length
    while (next < end) {
      const mid = Math.floor((next + end) / 2)
      if (points[mid]!.frame < frame) next = mid + 1
      else end = mid
    }
    if (next === 0 || next === points.length) return [...points[next === 0 ? 0 : points.length - 1]!.position]
    const a = points[next - 1]!,
      b = points[next]!
    const t = (frame - a.frame) / (b.frame - a.frame)
    return interpolateMotionPoint(a.position, b.position, t)
  }
  const secondsAtKeys = points.map((point) => point.frame / fps)
  /** 按局部秒查询同一分段线性轨迹；不将越界请求回退为端点。 */
  function trajectoryAt(seconds: number): { position: Vec3; velocity: Vec3 } {
    if (!Number.isFinite(seconds) || seconds < secondsAtKeys[0]! || seconds >= secondsAtKeys.at(-1)!)
      throw new Error('E_TRAJECTORY_TIME')
    let lo = 0,
      hi = secondsAtKeys.length
    while (lo < hi) {
      const mid = Math.floor((lo + hi) / 2)
      if (secondsAtKeys[mid]! <= seconds) lo = mid + 1
      else hi = mid
    }
    const right = Math.min(Math.max(lo, 1), points.length - 1)
    const a = points[right - 1]!,
      b = points[right]!
    const start = secondsAtKeys[right - 1]!,
      end = secondsAtKeys[right]!
    // A run of aliased keys has no unique position at the seam.
    if (seconds === start && secondsAtKeys[right - 2] === start)
      throw new Error('E_TRAJECTORY_TIME: adjacent keys lose precision')
    const { scale, span } = secondsSegment(start, end)
    const fraction = (seconds * scale - start * scale) / span
    const velocity = segmentVelocity(a, b, fps)
    const position =
      seconds === start ? ([...a.position] as Vec3) : interpolateMotionPoint(a.position, b.position, fraction)
    if (!position.every(Number.isFinite)) throw new Error('E_TRAJECTORY_TIME: state is not representable')
    return { position, velocity }
  }
  function contactVelocity(right: number): Vec3 {
    // The event clock must still distinguish both endpoints, but its
    // rounded endpoint seconds do not define the source derivative.
    secondsSegment(secondsAtKeys[right - 1]!, secondsAtKeys[right]!)
    return segmentVelocity(points[right - 1]!, points[right]!, fps)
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
    // A supported horizontal surface can only rotate about Y or translate in XZ.
    return [horizontal(0, 2, yawRate), subjectVelocity[1], horizontal(2, 0, -yawRate)]
  }
  const entries: DomainContact[] = []
  const contacts: DomainContact[] = []
  const keep = (event: DomainContact): DomainContact => {
    if (!Number.isFinite(event.seconds) || !event.relativeVelocity.every(Number.isFinite))
      throw new Error('E_TRAJECTORY_TIME: state is not representable')
    Object.freeze(event.worldPoint)
    Object.freeze(event.worldNormal)
    Object.freeze(event.relativeVelocity)
    return Object.freeze(event)
  }
  let crossingIndex = -1
  let initial: DomainContact | undefined
  const initialOverlap = points[0]!.position[1] < level
  if (initialOverlap || (points[0]!.position[1] === level && points[1]!.position[1] <= level)) {
    crossingIndex = 0
    const first = points[0]!,
      second = points[1]!
    const worldPoint: Vec3 = [first.position[0], level, first.position[2]]
    const velocity = contactVelocity(1)
    initial = keep({
      subjectId,
      partId,
      surfaceId,
      kind: initialOverlap || second.position[1] < level ? 'enter' : 'persist',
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
    const tangentStart = initial?.kind === 'persist' && contacts.at(-1) === initial
    const entering =
      (a.position[1] > level && b.position[1] <= level) ||
      (tangentStart && a.position[1] === level && b.position[1] < level)
    const leaving = a.position[1] <= level && b.position[1] > level
    if ((i === 1 && a.position[1] === level && b.position[1] > level) || (leaving && tangentStart)) continue
    if (!entering && !leaving) continue
    // 沿表面连续滑行后返回外侧仍是擦边；寻找两侧第一个非零间隙。
    const nextSide = b.position[1] === level ? points.slice(i + 1).find((p) => p.position[1] !== level) : undefined
    const previousSide =
      a.position[1] === level
        ? points
            .slice(0, i - 1)
            .reverse()
            .find((p) => p.position[1] !== level)
        : undefined
    if (entering && nextSide && nextSide.position[1] > level) continue
    if (leaving && previousSide && previousSide.position[1] > level) continue
    if (entering) crossingIndex++
    const fraction = planeCrossingFraction(a.position[1], b.position[1], level)
    // Contact geometry uses the local root, never a subtraction of rounded absolute times.
    const worldPoint = interpolateMotionPoint(a.position, b.position, fraction)
    worldPoint[1] = level
    const velocity = contactVelocity(i)
    const event = keep({
      subjectId,
      partId,
      surfaceId,
      kind: entering ? 'enter' : 'exit',
      seconds: crossingSeconds(a, b, level, fps),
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
    'water-track-v1',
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
  /** 沿贴水游动段等时间间隔采样，不将尾迹计作入水。 */
  function wake(intervalFrames: number, depth: number): WakeSample[] {
    if (!Number.isFinite(intervalFrames) || intervalFrames <= 0 || !Number.isFinite(depth) || depth < 0)
      throw new Error('E_WAKE_SAMPLE')
    const events: WakeSample[] = []
    for (let i = 0; i < contacts.length; i++) {
      const start = contacts[i]!
      if (start.kind === 'exit') continue
      const end = contacts[i + 1]
      const startFrame = start.seconds * fps
      const endFrame = end ? end.seconds * fps : points.at(-1)!.frame
      // 每次接触都有自己的发射时钟；离开边界属于下一段。
      let previousFrame = startFrame
      for (let index = 1; ; index++) {
        if (!Number.isSafeInteger(index)) throw new Error('E_WAKE_SAMPLE: emission index exceeds numeric precision')
        const frame = startFrame + index * intervalFrames
        if (end ? frame >= endFrame : frame > endFrame) break
        if (frame <= previousFrame) throw new Error('E_WAKE_SAMPLE: interval is below numeric precision')
        previousFrame = frame
        const p = at(frame),
          // 起点使用求交时保存的位置，不从秒反推帧再作一次边界判定。
          prev = index === 1 ? (start === initial ? points[0]!.position : start.worldPoint) : at(frame - intervalFrames)
        if ([p, prev].some(([, height]) => height > level || level - height > depth)) continue
        const velocity = p.map((v, j) => ((v - prev[j]!) * fps) / intervalFrames) as Vec3
        if (Math.hypot(velocity[0], velocity[2]) === 0) continue
        const worldPoint: Vec3 = [p[0], level, p[2]]
        events.push({
          contact: start,
          emissionIndex: index,
          seconds: frame / fps,
          worldPoint,
          relativeVelocity: relativeVelocity(worldPoint, velocity)
        })
      }
    }
    return events
  }
  Object.freeze(entries)
  return { at, trajectoryAt, entries, eventsIn, contactSource, bindContactSource, wake }
}

/** 运动域按同一秒从轨迹与朝向生产根结果；不读取人物姿态。 */
export function rootSampleAt(
  objectId: string,
  seconds: number,
  trajectoryAt: (seconds: number) => { position: Vec3; velocity: Vec3 },
  quaternion: [number, number, number, number]
): RootSample {
  if (
    !objectId ||
    !Number.isFinite(seconds) ||
    !Array.isArray(quaternion) ||
    quaternion.length !== 4 ||
    !quaternion.every(Number.isFinite)
  )
    throw new Error('E_ROOT_INPUT')
  const length = Math.hypot(...quaternion)
  if (!Number.isFinite(length) || length === 0) throw new Error('E_ROOT_INPUT')
  const sample = trajectoryAt(seconds)
  if (
    !sample ||
    !Array.isArray(sample.position) ||
    sample.position.length !== 3 ||
    !sample.position.every(Number.isFinite) ||
    !Array.isArray(sample.velocity) ||
    sample.velocity.length !== 3 ||
    !sample.velocity.every(Number.isFinite)
  )
    throw new Error('E_ROOT_TRAJECTORY')
  return {
    objectId,
    seconds,
    position: [...sample.position],
    quaternion: quaternion.map((value) => value / length) as [number, number, number, number],
    worldVelocity: [...sample.velocity]
  }
}

/** 弹道水滴按事件时间直接取样，支持乱序 seek。 */
export function dropletAt(entry: DomainContact, index: number, seconds: number): Vec3 | null {
  return dropletSample(entry, index, seconds)?.position ?? null
}

export function dropletSample(entry: DomainContact, index: number, seconds: number) {
  if (!Number.isSafeInteger(index) || index < 0 || !Number.isFinite(seconds)) throw new Error('E_DROPLET_SAMPLE')
  if (seconds < 0) return null
  const angle = index * 2.399963229728653
  const normalSpeed = Math.abs(entry.relativeVelocity[1])
  const launch = normalSpeed * (0.17 + 0.44 * ((Math.imul(index + 1, 0x6c8e9cf5) >>> 0) / 4294967296))
  const height = seconds * (launch - 4.905 * seconds)
  if (height < 0) return null
  const spread = normalSpeed * (0.07 + 0.32 * ((Math.imul(index + 1, 0x9e3779b9) >>> 0) / 4294967296))
  const vx = Math.cos(angle) * spread + entry.relativeVelocity[0] * 0.2
  const vz = Math.sin(angle) * spread + entry.relativeVelocity[2] * 0.2
  const position: Vec3 = [
    entry.worldPoint[0] + vx * seconds,
    entry.worldPoint[1] + height,
    entry.worldPoint[2] + vz * seconds
  ]
  const velocity: Vec3 = [vx, launch - 9.81 * seconds, vz]
  return { position, velocity }
}

/** 单位梁沿局部 Y 轴展开。备选轴避免垂直梁退化。 */
export function beamPose(T: any, from: Vec3, to: Vec3, section: [number, number], reference: Vec3 = [0, 0, 1]) {
  if (
    from.length !== 3 ||
    to.length !== 3 ||
    reference.length !== 3 ||
    section.length !== 2 ||
    ![...from, ...to, ...reference, ...section].every(Number.isFinite) ||
    section.some((n) => n <= 0)
  )
    throw new Error('E_BEAM_SECTION')
  const p = new T.Vector3(...from),
    q = new T.Vector3(...to)
  const y = q.clone().sub(p),
    length = y.length()
  if (length === 0) throw new Error('E_BEAM_LENGTH')
  y.normalize()
  const x = y.clone().cross(new T.Vector3(...reference))
  if (x.lengthSq() < 1e-10) x.crossVectors(y, Math.abs(y.x) < 0.8 ? new T.Vector3(1, 0, 0) : new T.Vector3(0, 1, 0))
  x.normalize()
  const z = x.clone().cross(y)
  return new T.Matrix4()
    .makeBasis(x, y, z)
    .scale(new T.Vector3(section[0], length, section[1]))
    .setPosition(p.lerp(q, 0.5))
}

/** 按路线总弧长均分，闭环的接头仅返回一次。 */
export function routeSamples(path: Vec3[], spacing: number, closed = false): Vec3[] {
  if (
    !Number.isFinite(spacing) ||
    spacing <= 0 ||
    path.length < 2 ||
    path.some((p) => p.length !== 3 || !p.every(Number.isFinite))
  )
    throw new Error('E_ROUTE_PATH')
  const segments: { a: Vec3; b: Vec3; start: number; length: number }[] = []
  let total = 0
  for (let i = 1; i < path.length + Number(closed); i++) {
    const a = path[i - 1]!,
      b = path[i % path.length]!
    const length = Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2])
    if (!length) continue
    segments.push({ a, b, start: total, length })
    total += length
  }
  if (!total || !Number.isFinite(total)) throw new Error('E_ROUTE_LENGTH')
  const count = Math.max(closed ? 3 : 1, Math.ceil(total / spacing))
  // The requested count including the open endpoint must fit a JS array.
  if (count + Number(!closed) > 2 ** 32 - 1) throw new Error('E_ROUTE_PATH: unrepresentable sample count')
  let k = 0
  const points = Array.from({ length: count }, (_, i) => {
    const d = total * (i / count)
    while (k < segments.length - 1 && d >= segments[k + 1]!.start) k++
    const { a, b, start, length } = segments[k]!
    const t = (d - start) / length
    if (t <= 0) return [...a] as Vec3
    if (t >= 1) return [...b] as Vec3
    return a.map((v, j) => v + (b[j]! - v) * t) as Vec3
  })
  if (!closed) points.push([...path.at(-1)!])
  return points
}
