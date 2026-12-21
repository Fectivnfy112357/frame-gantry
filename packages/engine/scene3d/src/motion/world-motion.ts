import type { DomainContact, SurfaceHit, Vec3 } from '@framegantry/schema'
import type { ArchivedSurface } from '../geometry/archived-ray.ts'
import { PARTICLE_BUDGET } from '@framegantry/game'
import { prepareWorldField, type WorldFieldSpec } from '@framegantry/raster/browser'
import { createFlowEmitter } from '../environment/flow.ts'
import { createParticleWindow } from '../environment/particles.ts'
import { prepareAffineContacts } from './contact.ts'
import { preparePiecewiseTrajectory } from './piecewise-trajectory.ts'
import { prepareContactStates, supportEvents } from './contact-intervals.ts'
import { waterVolumeEvents, wetSurface } from './water-volume.ts'

export type WorldSurface = {
  support?: true
  water?: {
    wakeSeconds: number
    decaySeconds: number
    shoreSlopeX: number
    levels?: readonly (readonly [number, number])[]
  }
  id: string
  min: Readonly<Vec3>
  max: Readonly<Vec3>
  velocity: Readonly<Vec3>
}
export type WorldSpray = {
  wind?: WorldFieldSpec & { components: 3 }
  windowSeconds: number
  ratePerSecond: number
  lifeSeconds: number
  acceleration: Readonly<Vec3>
}
export type WorldMotionInput = {
  object: string
  stepsPerSecond: number
  sourceSeconds: readonly [number, number]
  surfaces: readonly WorldSurface[]
  seed: number
  partId: string
  keys: readonly { frame: number; position: Readonly<Vec3> }[]
  spray?: WorldSpray
}
export type WorldContact = DomainContact & { isInitialOverlap: boolean }
export type WorldRayRecord = {
  reader: string
  operation: 'ray'
  origin: Vec3
  direction: Vec3
  unitDirection: Vec3
  maxDistance: number
  surfaceId?: string
  faceRule: 'effective-triangles-double-sided'
  targets: { surfaceId: string; revision: number; worldMatrix: number[] }[]
  surfaces?: ArchivedSurface[]
  support?: {
    surfaceId: string
    distance: number
    travel: number
    residual: number
    center: Vec3
    tip: Vec3
    normal: Vec3
  }
} & ({ complete: true; hits: SurfaceHit[] } | { complete: false; error: string })

export type WorldView = {
  viewProjection: number[]
  referenceUp: Vec3
  right: Vec3
  up: Vec3
  width: number
  height: number
  draws: number
}
export type WorldMotionSample = ReturnType<ReturnType<typeof prepareContactStates>['at']> & {
  position: Vec3
  velocity: Vec3
  surfaces: (WorldSurface & { wet?: ReturnType<typeof wetSurface> })[]
  particles: { surfaceId: string; crossingIndex: number; index: number; age: number; position: Vec3; velocity: Vec3 }[]
}

const axes = [0, 1, 2] as const
const named = (x: unknown) => typeof x === 'string' && x.trim().length > 0

function vector(v: Readonly<Vec3>): Vec3 {
  if (!Array.isArray(v) || v.length !== 3 || !axes.every((i) => Number.isFinite(v[i])))
    throw Error('E_WORLD_MOTION: invalid world vector')
  return [v[0], v[1], v[2]]
}

// 所有表面以同一源秒零点为基准，分段调用求交时需换算为该段起点。
function translated(surface: WorldSurface, seconds: number) {
  const move = (p: Readonly<Vec3>) => vector(p.map((x, i) => x + seconds * surface.velocity[i]!) as Vec3)
  const min = move(surface.min)
  const max = move(surface.max)
  if (axes.some((i) => min[i] >= max[i])) throw Error('E_CONTACT_BOUNDS: collapsed surface ' + surface.id)
  return {
    id: surface.id,
    min,
    max,
    velocity: vector(surface.velocity),
    ...(surface.support ? { support: true as const } : {}),
    ...(surface.water ? { water: structuredClone(surface.water) } : {})
  }
}

type Box = ReturnType<typeof translated>
type Point = { p: Vec3; box: Box }
// 同时命中多面时沿用仿射求交的上面优先顺序。
const faces = [
  [1, 1],
  [0, -1],
  [0, 1],
  [1, -1],
  [2, -1],
  [2, 1]
] as const
type Face = (typeof faces)[number]
function gap({ p, box }: Point, [axis, sign]: Face) {
  return sign * (p[axis] - (sign < 0 ? box.min : box.max)[axis])
}

// 仅在沿某个边界平面停留时检查线段是否与实际有限面重叠。
function rejectFaceTravel(a: Point, b: Point) {
  if (!faces.some((face) => gap(a, face) === 0 && gap(b, face) === 0)) return
  let start = 0,
    end = 1
  for (const face of faces) {
    const from = gap(a, face),
      to = gap(b, face)
    if (from > 0 && to > 0) return
    if (from > 0) start = Math.max(start, from / (from - to))
    if (to > 0) end = Math.min(end, from / (from - to))
  }
  if (start < end) throw Error('E_WORLD_MOTION: unresolved travel on boundary ' + a.box.id)
}

// 键上两侧的开邻域决定是否穿越。右段从边界向外走时，单段求交本身不会报告退出。
function keyCrossing(left: Point, key: Point, right: Point) {
  if (faces.some((face) => gap(key, face) > 0)) return
  const on = faces.filter((face) => gap(key, face) === 0)
  if (!on.length) return
  const inside = (other: Point) => on.every((face) => gap(other, face) < 0)
  const before = inside(left),
    after = inside(right)
  if (before === after) return
  const [axis, sign] = on.find((face) => gap(after ? left : right, face) > 0) ?? on[0]!
  const worldNormal: Vec3 = [0, 0, 0]
  worldNormal[axis] = sign
  return { kind: after ? ('enter' as const) : ('exit' as const), worldNormal }
}

function contacts(
  identity: { subjectId: string; partId: string },
  surface: WorldSurface,
  path: ReturnType<typeof preparePiecewiseTrajectory>
) {
  const { points, secondsAtKeys } = path
  const keys = points.map(({ position }, i) => ({ p: position, box: translated(surface, secondsAtKeys[i]!) }))
  const events: WorldContact[] = []
  let next = 0,
    active: number | undefined
  function add(event: DomainContact, isInitialOverlap: boolean) {
    if ((event.kind === 'enter') !== (active === undefined) || event.seconds <= (events.at(-1)?.seconds ?? -Infinity))
      throw Error('E_CONTACT_TIME: inconsistent crossing ' + surface.id)
    if (event.kind === 'enter') active = next++
    events.push({ ...event, crossingIndex: active!, isInitialOverlap })
    if (event.kind === 'exit') active = undefined
  }
  for (let i = 0; i + 1 < keys.length; i++) {
    const a = keys[i]!,
      b = keys[i + 1]!
    const source = { from: secondsAtKeys[i]!, to: secondsAtKeys[i + 1]! }
    const velocity = path.contactVelocity(i + 1)
    rejectFaceTravel(a, b)
    const seam = i > 0 && keyCrossing(keys[i - 1]!, a, b)
    if (seam)
      add(
        {
          ...identity,
          ...seam,
          surfaceId: surface.id,
          crossingIndex: 0,
          seconds: source.from,
          worldPoint: a.p,
          relativeVelocity: vector(velocity.map((x, j) => x - surface.velocity[j]!) as Vec3)
        },
        false
      )
    const candidates = prepareAffineContacts({
      identity,
      position: a.p,
      velocity,
      source,
      surfaces: [{ ...a.box, mode: 'permeable' }]
    })(source)
    for (const { event, isInitialOverlap } of candidates) {
      if (i > 0 && event.seconds === source.from) continue
      // 速度除法的舍入可能将精确末键上的根放入段内。由下一个键统一判定，不吸附邻近根。
      if (
        !isInitialOverlap &&
        faces.some(([axis, sign]) => event.worldNormal[axis] === sign && gap(b, [axis, sign]) === 0)
      )
        continue
      add(event, isInitialOverlap)
    }
  }
  return events
}

function emitters(events: WorldContact[], spray: WorldSpray | undefined, seed: number, stepsPerSecond: number) {
  if (spray === undefined) return []
  if (spray.wind && spray.wind.components !== 3) throw Error('E_FLOW_TRANSPORT')
  const field = spray.wind && prepareWorldField(spray.wind)
  const acceleration = vector(spray.acceleration)
  const { lifeSeconds, ratePerSecond, windowSeconds } = spray
  createParticleWindow({ startSeconds: 0, stopSeconds: windowSeconds, ratePerSecond, lifeSeconds })
  return events
    .filter((e) => e.kind === 'enter' && !e.isInitialOverlap)
    .map((event) => {
      const { subjectId, partId, surfaceId, crossingIndex, worldPoint, worldNormal, relativeVelocity, seconds } = event
      const speed = -axes.reduce<number>((sum, i) => sum + worldNormal[i] * relativeVelocity[i], 0)
      if (!(speed > 0)) throw Error('E_WORLD_MOTION: missing incidence direction')
      const emitter = createFlowEmitter({
        id: JSON.stringify([subjectId, partId, surfaceId, crossingIndex]),
        seed,
        mouth: worldPoint,
        direction: worldNormal,
        initialSpeed: [speed, speed],
        ...(field
          ? {
              transport: {
                stepsPerSecond,
                sampleAt: (position: Vec3, t: number) => field.sampleAt(position, t) as Vec3
              }
            }
          : {}),
        acceleration,
        startSeconds: seconds,
        stopSeconds: seconds + windowSeconds,
        ratePerSecond,
        lifeSeconds
      })
      return { surfaceId, crossingIndex, emitter }
    })
}

/** 只依赖值。完整轨迹在挂载准备期计算，任何读取顺序均不派发事件。 */
export function prepareWorldMotion(input: WorldMotionInput) {
  const { object, partId, stepsPerSecond, sourceSeconds, seed } = input
  if (
    !named(object) ||
    !named(partId) ||
    !Number.isFinite(seed) ||
    !Number.isFinite(stepsPerSecond) ||
    stepsPerSecond <= 0 ||
    !Array.isArray(input.keys) ||
    input.keys.length < 2 ||
    !Array.isArray(input.surfaces) ||
    !Array.isArray(sourceSeconds) ||
    sourceSeconds.length !== 2 ||
    !(sourceSeconds[0] >= 0 && sourceSeconds[1] > sourceSeconds[0])
  )
    throw Error('E_WORLD_MOTION: invalid object, keys or time base')
  const path = preparePiecewiseTrajectory(
    Array.from(input.keys, ({ frame, position }) => ({ frame, position: vector(position) })),
    stepsPerSecond
  )
  if (
    path.secondsAtKeys[0] !== sourceSeconds[0] ||
    path.secondsAtKeys.at(-1)! !== sourceSeconds[1] ||
    !Number.isFinite(sourceSeconds[1])
  )
    throw Error('E_WORLD_MOTION: keys must cover the declared source interval')
  const ids = new Set<string>()
  const surfaces = Array.from(input.surfaces, (s) => {
    if (!named(s.id) || ids.has(s.id)) throw Error('E_WORLD_MOTION: duplicate or missing surface ID')
    ids.add(s.id)
    if (s.water && s.support) throw Error('E_WORLD_MOTION: conflicting surface modes')
    return translated({ ...s, min: vector(s.min), max: vector(s.max), velocity: vector(s.velocity) }, 0)
  })
  const events = surfaces.flatMap((s) =>
    s.support
      ? supportEvents(object, partId, s, path)
      : s.water
        ? waterVolumeEvents(object, partId, s, path)
        : contacts({ subjectId: object, partId }, s, path)
  )
  events.sort((a, b) => a.seconds - b.seconds || (a.surfaceId < b.surfaceId ? -1 : a.surfaceId > b.surfaceId ? 1 : 0))
  for (const event of events) {
    Object.freeze(event.worldPoint)
    Object.freeze(event.worldNormal)
    Object.freeze(event.relativeVelocity)
    Object.freeze(event)
  }
  Object.freeze(events)
  const contactState = prepareContactStates(path, events, surfaces, stepsPerSecond)
  const sources = emitters(
    events.filter((e) => !surfaces.find((s) => s.id === e.surfaceId)?.support),
    input.spray,
    seed,
    stepsPerSecond
  )
  return {
    events,
    intervals: contactState.intervals,
    wakes: contactState.wakes,
    sampleAt(seconds: number): WorldMotionSample {
      const state = path.trajectoryAt(seconds)
      const particles: WorldMotionSample['particles'] = []
      for (const { surfaceId, crossingIndex, emitter } of sources) {
        for (const sample of emitter.sampleAt(seconds)) {
          if (particles.length >= PARTICLE_BUDGET) throw Error('E_GAME_PARTICLE_BUDGET: world emission exceeds budget')
          particles.push({ surfaceId, crossingIndex, ...sample })
        }
      }
      return {
        ...state,
        ...contactState.at(seconds, state.position, state.velocity),
        surfaces: surfaces.map((s) => ({
          ...translated(s, seconds),
          ...(s.water ? { wet: wetSurface(s, seconds) } : {})
        })),
        particles
      }
    }
  }
}
