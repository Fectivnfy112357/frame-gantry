import type { Vec3 } from '@framegantry/schema'
import { sampleIndexAt } from '@framegantry/det'
import type { WorldContact, WorldSurface } from './world-motion.ts'
import type { preparePiecewiseTrajectory } from './piecewise-trajectory.ts'
import { sampleWake } from '../environment/wake.ts'
import { wetSurface } from './water-volume.ts'

type Path = ReturnType<typeof preparePiecewiseTrajectory>
const axis = [0, 1, 2] as const
function relative(v: Vec3, s: WorldSurface): Vec3 {
  return axis.map((i) => v[i] - s.velocity[i]) as Vec3
}

/** 移动支撑面限无旋转的上平面。接触两侧由相邻解析段证明，单点相切不生成停留。 */
export function supportEvents(subjectId: string, partId: string, s: WorldSurface, path: Path) {
  const { points, secondsAtKeys: t } = path
  const events: WorldContact[] = []
  let attached = false,
    index = 0
  const local = points.map(({ position: p }, i) => axis.map((k) => p[k] - s.velocity[k] * t[i]!) as Vec3)
  const inside = (p: Vec3) => [0, 2].every((k) => p[k]! >= s.min[k]! && p[k]! <= s.max[k]!)
  for (let i = 0; i < points.length - 1; i++) {
    const a = local[i]!,
      b = local[i + 1]!
    const on = a[1] === s.max[1] && b[1] === s.max[1]
    if (on && (!inside(a) || !inside(b))) throw Error('E_CONTACT_SUPPORT: key required at platform edge')
    if (a[1] < s.max[1] || b[1] < s.max[1]) throw Error('E_CONTACT_SUPPORT: penetration unsupported')
    if (attached === on) continue
    const velocity = path.contactVelocity(on && i > 0 ? i : i + 1)
    events.push({
      subjectId,
      partId,
      surfaceId: s.id,
      worldNormal: [0, 1, 0],
      worldPoint: points[i]!.position,
      seconds: t[i]!,
      kind: on ? 'enter' : 'exit',
      relativeVelocity: relative(velocity, s),
      crossingIndex: index,
      isInitialOverlap: i === 0
    })
    attached = on
    if (!on) index++
  }
  return events
}

export function contactIntervals(events: readonly WorldContact[], from: number, to: number) {
  if (!Number.isFinite(from) || !Number.isFinite(to) || from >= to) throw Error('E_CONTACT_WINDOW')
  const result: {
    start: number
    end: number
    enter: number
    exit: number | null
    surfaceId: string
    crossingIndex: number
    initial: boolean
  }[] = []
  const active = new Map<string, (typeof result)[number]>()
  const next = new Map<string, number>()
  for (const [i, e] of events.entries()) {
    const key = JSON.stringify([e.subjectId, e.partId, e.surfaceId])
    const prior = active.get(key)
    if (
      !(e.seconds >= from && e.seconds < to) ||
      e.crossingIndex !== (next.get(key) ?? 0) ||
      (e.isInitialOverlap && (e.kind !== 'enter' || e.seconds !== from))
    )
      throw Error('E_CONTACT_INTERVAL: invalid identity or time')
    if (e.kind === 'enter') {
      if (prior) throw Error('E_CONTACT_INTERVAL: duplicate entry')
      const interval = {
        start: e.seconds,
        end: to,
        enter: i,
        exit: null,
        surfaceId: e.surfaceId,
        crossingIndex: e.crossingIndex,
        initial: e.isInitialOverlap
      }
      result.push(interval)
      active.set(key, interval)
    } else {
      if (!prior || prior.start >= e.seconds) throw Error('E_CONTACT_INTERVAL: unmatched exit')
      prior.end = e.seconds
      prior.exit = i
      active.delete(key)
      next.set(key, e.crossingIndex + 1)
    }
  }
  return Object.freeze(result.map((row) => Object.freeze(row)))
}

export function prepareContactStates(
  path: Path,
  events: readonly WorldContact[],
  surfaces: WorldSurface[],
  fps: number
) {
  const intervals = contactIntervals(events, path.secondsAtKeys[0]!, path.secondsAtKeys.at(-1)!)
  const byId = new Map(surfaces.map((s) => [s.id, s]))
  const wakes = surfaces.flatMap((s) => {
    if (!s.water) return []
    const { wakeSeconds, decaySeconds } = s.water
    if (!(wakeSeconds > 0 && decaySeconds > 0 && Number.isFinite(decaySeconds))) throw Error('E_WATER_INPUT')
    const contacts = events.filter((e) => e.surfaceId === s.id)
    const first = contacts[0]
    const rows = sampleWake(
      {
        fps,
        lastFrame: path.points.at(-1)!.frame,
        contacts,
        at: path.at,
        ...(first?.isInitialOverlap ? { initial: { contact: first, position: first.worldPoint } } : {}),
        planeHeightAt: (t) => wetSurface(s, t / fps).height,
        relativeVelocity: (_point, v) => relative(v, s)
      },
      wakeSeconds,
      s.max[1] - s.min[1] + Math.max(0, ...(s.water.levels ?? []).map((r) => r[1])),
      () => true,
      'relative'
    )
    return rows
      .filter((r) => r.seconds < path.secondsAtKeys.at(-1)!)
      .map((r) => ({
        surfaceId: s.id,
        crossingIndex: r.contact.crossingIndex,
        index: r.emissionIndex,
        seconds: r.seconds,
        point: r.worldPoint,
        velocity: r.relativeVelocity,
        decaySeconds
      }))
  })
  for (const row of wakes) {
    Object.freeze(row.velocity)
    Object.freeze(row.point)
    Object.freeze(row)
  }
  Object.freeze(wakes)
  return {
    intervals,
    wakes,
    at(seconds: number, position: Vec3, velocity: Vec3) {
      const contacts = intervals
        .filter((r) => r.start <= seconds && seconds < r.end)
        .map((row) => {
          const s = byId.get(row.surfaceId)!
          const local = axis.map((i) => position[i] - s.min[i] - s.velocity[i] * seconds) as Vec3
          const v = relative(velocity, s)
          const wet = s.water ? wetSurface(s, seconds) : undefined
          if (wet) v[1] = velocity[1] - wet.velocity[1]
          const kind = s.support ? (v[0] || v[2] ? 'sliding' : 'attached') : 'inside'
          return {
            surfaceId: s.id,
            crossingIndex: row.crossingIndex,
            local,
            normal: events[row.enter]!.worldNormal,
            relativeVelocity: v,
            kind,
            depth: wet ? wet.height - position[1] : s.max[1] - s.min[1] - local[1]
          }
        })
      // 反馈仅影响下一源步及之后的着色，不反写触发自己的轨迹或物理水面。
      const feedback = wakes.flatMap((w) => {
        const age = seconds - (sampleIndexAt(w.seconds, fps) + 1) / fps
        if (age < 0 || age >= w.decaySeconds) return []
        const [x, , z] = w.velocity,
          speed = Math.hypot(x, z),
          weight = 1 - age / w.decaySeconds
        return [{ ...w, age, foam: speed * weight, direction: [-x / speed, 0, -z / speed] as Vec3 }]
      })
      return { contacts, feedback }
    }
  }
}
