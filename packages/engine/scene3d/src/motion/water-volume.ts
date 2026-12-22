import type { Vec3 } from '@framegantry/schema'
import type { WorldContact, WorldSurface } from './world-motion.ts'
import type { preparePiecewiseTrajectory } from './piecewise-trajectory.ts'

/** 水位键为相对静水面的米制增量。湿区、碰撞和尾流共用这一解析函数。 */
export function wetSurface(s: WorldSurface, seconds: number) {
  const { levels, shoreSlopeX } = s.water!
  let offset = 0,
    rate = 0
  if (levels) {
    if (seconds < levels[0]![0] || seconds > levels.at(-1)![0]) throw Error('E_WATER_LEVEL: uncovered time')
    const next = levels.findIndex(([t]) => t > seconds)
    const i = next < 0 ? levels.length - 1 : next
    const [from, a] = levels[i - 1]!,
      [to, b] = levels[i]!
    rate = (b - a) / (to - from)
    offset = seconds === to ? b : a + (seconds - from) * rate
  }
  const height = s.max[1] + s.velocity[1] * seconds + offset,
    base = s.min[1] + s.velocity[1] * seconds
  const x0 = s.min[0] + s.velocity[0] * seconds
  const x1 = Math.min(s.max[0] + s.velocity[0] * seconds, shoreSlopeX ? x0 + (height - base) / shoreSlopeX : Infinity)
  if (![height, base, x0, x1, rate].every(Number.isFinite) || x1 <= x0 || height <= base)
    throw Error('E_WATER_LEVEL: collapsed water')
  return { height, x0, x1, base, velocity: [s.velocity[0], s.velocity[1] + rate, s.velocity[2]] as Vec3 }
}

/** 在随水域平移的坐标系里裁剪每个线段。斜床和水面共用边界，不在干岸补水平面事件。 */
export function waterVolumeEvents(
  subjectId: string,
  partId: string,
  s: WorldSurface,
  path: ReturnType<typeof preparePiecewiseTrajectory>
) {
  const { secondsAtKeys, points } = path
  const levels = s.water!.levels
  if (
    levels &&
    (levels.length < 2 ||
      levels.some(([time, value], i) => ![time, value].every(Number.isFinite) || (i && time <= levels[i - 1]![0])))
  )
    throw Error('E_WATER_LEVEL: invalid keys')
  const t = [
    ...new Set([
      ...secondsAtKeys,
      ...(levels ?? []).map((row) => row[0]).filter((time) => time > secondsAtKeys[0]! && time < secondsAtKeys.at(-1)!)
    ])
  ].sort((a, b) => a - b)
  const slope = s.water!.shoreSlopeX
  const norm = Math.hypot(slope, 1)
  if (!Number.isFinite(norm) || slope < 0) throw Error('E_WATER_BANK')
  const faces: Vec3[] = [
    [0, 1, 0],
    [-1, 0, 0],
    [1, 0, 0],
    [0, 0, -1],
    [0, 0, 1],
    [slope / norm, -1 / norm, 0]
  ]
  const gaps = t.map((seconds, i) => {
    const p = i === t.length - 1 ? points.at(-1)!.position : path.trajectoryAt(seconds).position
    const [x, y, z] = p.map((v, k) => v - s.velocity[k]! * t[i]!) as Vec3
    return [
      p[1] - wetSurface(s, seconds).height,
      s.min[0] - x,
      x - s.max[0],
      s.min[2] - z,
      z - s.max[2],
      s.min[1] + (x - s.min[0]) * slope - y
    ]
  })
  const spans: { start: number; end: number; entry: number; exit: number; first: number; last: number }[] = []
  for (let i = 0; i < t.length - 1; i++) {
    let from = 0,
      to = 1,
      entry = -1,
      exit = -1
    for (let k = 0; k < faces.length; k++) {
      const a = gaps[i]![k]!,
        b = gaps[i + 1]![k]!
      if (!Number.isFinite(a - b)) throw Error('E_WATER_BANK')
      if (a >= 0 && b >= 0) {
        to = 0
        break
      }
      if (a >= 0 && a / (a - b) >= from) {
        entry = k
        from = a / (a - b)
      }
      if (b >= 0 && a / (a - b) <= to) {
        exit = k
        to = a / (a - b)
      }
    }
    if (from >= to) continue
    const at = (f: number) => (f === 1 ? t[i + 1]! : t[i]! + (t[i + 1]! - t[i]!) * f)
    const start = at(from),
      end = at(to),
      previous = spans.at(-1)
    if (start >= end || (from > 0 && start === t[i]) || (to < 1 && end === t[i + 1])) throw Error('E_WATER_PRECISION')
    if (previous && previous.end === start) Object.assign(previous, { end, exit, last: i })
    else spans.push({ start, end, entry, exit, first: i, last: i })
  }
  const events: WorldContact[] = []
  spans.forEach(({ start, end, entry, exit, first, last }, crossingIndex) => {
    function add(kind: 'enter' | 'exit', seconds: number, side: number, segment: number) {
      const velocity = path.trajectoryAt(t[segment]!).velocity
      const surfaceVelocity = side === 0 ? wetSurface(s, t[segment]!).velocity : s.velocity
      const relativeVelocity = velocity.map((v, i) => v - surfaceVelocity[i]!) as Vec3
      const worldNormal = faces[side] ?? faces[0]!
      events.push({
        subjectId,
        partId,
        surfaceId: s.id,
        crossingIndex,
        kind,
        seconds,
        relativeVelocity,
        worldNormal,
        worldPoint: path.trajectoryAt(seconds).position,
        isInitialOverlap: kind === 'enter' && side < 0 && start === t[0]
      })
    }
    add('enter', start, entry, first)
    if (end < t.at(-1)!) add('exit', end, exit, last)
  })
  return events
}
