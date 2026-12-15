import type { Vec3 } from './model-doc.ts'

export interface MotionPoint {
  frame: number
  position: Vec3
}
export interface EntryEvent {
  subject: string
  surface: string
  frame: number
  position: Vec3
  normal: Vec3
  velocity: Vec3
}

/** 身体接触点在静水面上的交点。越过水面才产生事件，不依赖绘制先后。 */
export function waterTrack(subject: string, surface: string, keys: MotionPoint[], level: number, fps: number) {
  if (
    !subject ||
    !surface ||
    !Number.isFinite(level) ||
    !Number.isFinite(fps) ||
    fps <= 0 ||
    !Array.isArray(keys) ||
    keys.length < 2
  )
    throw new Error('E_WATER_TRACK: invalid track or clock')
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
    return a.position.map((x, i) => x + (b.position[i]! - x) * t) as Vec3
  }
  const entries: EntryEvent[] = []
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1]!,
      b = points[i]!
    if (a.position[1] <= level || b.position[1] > level) continue
    const span = b.frame - a.frame
    const frame = a.frame + (span * (a.position[1] - level)) / (a.position[1] - b.position[1])
    const position = a.position.map((x, j) => x + ((b.position[j]! - x) * (frame - a.frame)) / span) as Vec3
    position[1] = level
    const velocity = a.position.map((v, k) => ((b.position[k]! - v) * fps) / span) as Vec3
    entries.push({ subject, surface, frame, position, normal: [0, 1, 0], velocity })
  }
  /** 沿贴水游动段等时间间隔采样，不将尾迹计作入水。 */
  function wake(intervalFrames: number, depth: number): EntryEvent[] {
    if (!Number.isFinite(intervalFrames) || intervalFrames <= 0 || !Number.isFinite(depth) || depth < 0)
      throw new Error('E_WAKE_SAMPLE')
    const events: EntryEvent[] = []
    for (let frame = points[0]!.frame + intervalFrames; frame <= points.at(-1)!.frame; frame += intervalFrames) {
      const p = at(frame),
        prev = at(frame - intervalFrames)
      if ([p, prev].some(([, height]) => height > level || level - height > depth)) continue
      const velocity = p.map((v, i) => ((v - prev[i]!) * fps) / intervalFrames) as Vec3
      if (Math.hypot(velocity[0], velocity[2]) === 0) continue
      events.push({ subject, surface, frame, position: [p[0], level, p[2]], normal: [0, 1, 0], velocity })
    }
    return events
  }
  return { at, entries, wake }
}

/** 弹道水滴按事件时间直接取样，支持乱序 seek。 */
export function dropletAt(entry: EntryEvent, index: number, seconds: number): Vec3 | null {
  return dropletSample(entry, index, seconds)?.position ?? null
}

export function dropletSample(entry: EntryEvent, index: number, seconds: number) {
  if (!Number.isSafeInteger(index) || index < 0 || !Number.isFinite(seconds)) throw new Error('E_DROPLET_SAMPLE')
  if (seconds < 0) return null
  const angle = index * 2.399963229728653
  // 仰角与初速分别采样，避免水滴全部落在同一条抛物面上。
  const normalSpeed = Math.abs(entry.velocity[1])
  const launch = normalSpeed * (0.17 + 0.44 * ((Math.imul(index + 1, 0x6c8e9cf5) >>> 0) / 4294967296))
  const height = seconds * (launch - 4.905 * seconds)
  if (height < 0) return null
  const spread = normalSpeed * (0.07 + 0.32 * ((Math.imul(index + 1, 0x9e3779b9) >>> 0) / 4294967296))
  const vx = Math.cos(angle) * spread + entry.velocity[0] * 0.2
  const vz = Math.sin(angle) * spread + entry.velocity[2] * 0.2
  const position: Vec3 = [
    entry.position[0] + vx * seconds,
    entry.position[1] + height,
    entry.position[2] + vz * seconds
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
  if (!total) throw new Error('E_ROUTE_LENGTH')
  const count = Math.max(closed ? 3 : 1, Math.ceil(total / spacing))
  let k = 0
  const points = Array.from({ length: count }, (_, i) => {
    const d = (total * i) / count
    while (k < segments.length - 1 && d >= segments[k + 1]!.start) k++
    const { a, b, start, length } = segments[k]!
    return a.map((v, j) => v + ((b[j]! - v) * (d - start)) / length) as Vec3
  })
  if (!closed) points.push([...path.at(-1)!])
  return points
}
