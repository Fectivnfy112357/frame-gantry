/**
 * 镜绑定 → 位姿：装配图的每条镜用 `scale`（已知高度）与 `view`（方向）解出
 * 逐帧机位与速度，交给结构记录（`confirmed(solve)`）与宿主逐帧应用。
 *
 * 口径写死在这里：
 *  - 作者未声明位置时保留原有原点约定；已观察并采用的自动镜位追踪实际主体范围。
 *  - 距离只来自尺度参照：`resolveScale(scale, {fov, frameHeightPx})`；
 *  - 方向只来自 `view`（azimuth/elevation 度，缺省 25/8），与 `cameraRig` 同一坐标约定；
 *  - 差分在镜界处断开（跨镜不做速度差），声明硬切也断开；
 *  - 任一镜缺 `scale` 就整体返回 null：不拿半张图冒充「产位姿」。
 */
import { resolveScale, type ScaleSolution } from '@framegantry/authoring/internal'
import type { AssemblyDoc } from '@framegantry/schema'
import type { CameraTrackValue, CameraFrameFact, CameraSpeedFact } from '@framegantry/schema/internal'

export type Vec3 = [number, number, number]
export const DEFAULT_SHOT_AZIMUTH = 25
export type ObservedShotFraming = ReadonlyArray<{
  from: number
  to: number
  center: Vec3
  halfExtents: Vec3
  aspect: number
  referenceUp: Vec3
}>

export interface ShotPose {
  frame: number
  position: Vec3
  target: Vec3
  fov: number
  roll?: number
}

export interface ShotTrack {
  /** 结构记录里的相机节（confirmed/solve）。 */
  value: CameraTrackValue
  /** 宿主逐帧应用用的最小位姿表（可序列化）。 */
  hostTrack: ShotPose[]
  /** 每条镜解出来的尺度（距离与像素/单位），供证据按字段名查。 */
  shots: Array<{ shot: number; from: number; to: number; scale: ScaleSolution }>
}

function poseAt(
  shot: NonNullable<AssemblyDoc['camera']>['shots'][number],
  scale: ScaleSolution
): { position: Vec3; fov: number; roll: number } {
  const view = shot.view ?? {}
  const az = ((view.azimuth ?? DEFAULT_SHOT_AZIMUTH) * Math.PI) / 180
  const el = ((view.elevation ?? 8) * Math.PI) / 180
  const d = scale.distance
  return {
    position: [d * Math.cos(el) * Math.sin(az), d * Math.sin(el), d * Math.cos(el) * Math.cos(az)],
    fov: view.fov ?? scale.fov,
    roll: view.roll ?? 0
  }
}

const dot = (a: readonly number[], b: readonly number[]) => a.reduce((sum, n, i) => sum + n * b[i]!, 0)

const cross = ([x, y, z]: Vec3, [a, b, c]: Vec3): Vec3 => [y * c - z * b, z * a - x * c, x * b - y * a]

function frameProjection(offset: Vec3, rollDeg: number, fov: number, aspect: number, referenceUp: Vec3) {
  const length = Math.hypot(...offset)
  const forward = offset.map((n) => n / length) as Vec3
  const crossUp = cross(referenceUp, forward)
  const horizontal = Math.hypot(...crossUp)
  if (
    !Number.isFinite(length) ||
    !Number.isFinite(horizontal) ||
    horizontal <= 1e-6 ||
    !Number.isFinite(aspect) ||
    aspect <= 0
  )
    return undefined
  const right = crossUp.map((n) => n / horizontal) as Vec3
  const up = cross(forward, right)
  const roll = (rollDeg * Math.PI) / 180
  const cos = Math.cos(roll),
    sin = Math.sin(roll)
  const xAxis = right.map((n, i) => n * cos + up[i]! * sin)
  const yAxis = up.map((n, i) => n * cos - right[i]! * sin)
  const tanY = Math.tan((fov * Math.PI) / 360)
  return {
    length,
    corner: (p: readonly number[]) => ({
      z: dot(p, forward),
      x: dot(p, xAxis) / (tanY * aspect),
      y: dot(p, yAxis) / tanY
    })
  }
}

type ProjectedCorner = { x: number; y: number; z: number }
function projectedCorners(
  projection: NonNullable<ReturnType<typeof frameProjection>>,
  min: readonly number[],
  max: readonly number[],
  target: readonly number[]
): ProjectedCorner[] {
  return [min[0]!, max[0]!].flatMap((x) =>
    [min[1]!, max[1]!].flatMap((y) =>
      [min[2]!, max[2]!].map((z) => projection.corner([x - target[0]!, y - target[1]!, z - target[2]!]))
    )
  )
}

function projectedFrame(corners: readonly ProjectedCorner[], distance: number) {
  let minY = Infinity,
    maxY = -Infinity,
    fit = true
  for (const { x, y, z } of corners) {
    const depth = distance - z
    if (depth <= 0) return undefined
    const u = x / depth,
      v = y / depth
    if (![u, v].every(Number.isFinite)) return undefined
    minY = Math.min(minY, v)
    maxY = Math.max(maxY, v)
    fit = fit && Math.abs(u) <= 1 + 1e-12 && Math.abs(v) <= 1 + 1e-12
  }
  return { height: (maxY - minY) / 2, fit }
}

/** Recheck that the subject really obeys the authored framing from the adopted
 * viewport, not only at the surveyed bounding-box center. */
export function readShotFraming(viewProjection: readonly number[], bounds: { min: Vec3; max: Vec3 }) {
  if (viewProjection.length !== 16 || !viewProjection.every(Number.isFinite)) return undefined
  let minY = Infinity,
    maxY = -Infinity,
    fit = true
  for (const x of [bounds.min[0], bounds.max[0]])
    for (const y of [bounds.min[1], bounds.max[1]])
      for (const z of [bounds.min[2], bounds.max[2]]) {
        const row = (at: number) =>
          viewProjection[at]! * x + viewProjection[4 + at]! * y + viewProjection[8 + at]! * z + viewProjection[12 + at]!
        const w = row(3)
        if (!Number.isFinite(w) || w <= 0) return undefined
        const u = row(0) / w,
          v = row(1) / w,
          depth = row(2) / w
        if (![u, v, depth].every(Number.isFinite)) return undefined
        minY = Math.min(minY, v)
        maxY = Math.max(maxY, v)
        fit = fit && Math.abs(u) <= 1 + 1e-12 && Math.abs(v) <= 1 + 1e-12 && Math.abs(depth) <= 1 + 1e-12
      }
  return { height: (maxY - minY) / 2, fit }
}

/** Use actual frustum occupancy. An impossible explicit proportion yields a
 * safe distance for evidence collection but must not be adopted. */
function fitDistance(
  pose: ReturnType<typeof poseAt>,
  framing: ObservedShotFraming[number],
  proportion: number
): number {
  const projection = frameProjection(pose.position, pose.roll, pose.fov, framing.aspect, framing.referenceUp)
  if (!projection) throw new Error('E_CAMERA_SELECTION: cannot frame the admitted subject at this elevation/aspect')
  const extents = framing.halfExtents
  const corners = projectedCorners(
    projection,
    extents.map((x) => -x),
    extents,
    [0, 0, 0]
  )
  const minimum = Math.max(...corners.map(({ x, y, z }) => z + Math.max(Math.abs(x), Math.abs(y))), 1e-8) * (1 + 1e-12)
  let low = minimum
  if ((projectedFrame(corners, low)?.height ?? 0) <= proportion) return low
  let high = Math.max(low * 2, projection.length)
  while ((projectedFrame(corners, high)?.height ?? 0) > proportion) high *= 2
  if (!Number.isFinite(high)) throw new Error('E_CAMERA_SELECTION: cannot certify a finite subject distance')
  for (let step = 0; step < 56; step++) {
    const mid = (low + high) / 2
    if (projectedFrame(corners, mid)!.height > proportion) low = mid
    else high = mid
  }
  return high
}

export function solveShotTrack(
  doc: AssemblyDoc,
  opts: { frameHeightPx: number; observed?: ObservedShotFraming }
): ShotTrack | null {
  const shots = doc.camera?.shots ?? []
  if (shots.length === 0) return null
  if (!shots.every((s) => s.scale !== undefined)) return null
  const duration = doc.composition.durationFrames
  const fps = doc.composition.fps
  const scales: Array<{ shot: number; from: number; to: number; scale: ScaleSolution }> = []
  const poses: ShotPose[] = []
  const frames: CameraFrameFact[] = []
  const speeds: CameraSpeedFact[] = []
  const cutBreaks = new Set<number>()
  const distances = new Map<string, number>()
  for (const [i, shot] of shots.entries()) {
    const scale = resolveScale(shot.scale!, { fov: shot.view?.fov ?? 35, frameHeightPx: opts.frameHeightPx })
    scales.push({ shot: i, from: shot.from, to: shot.to, scale })
    if (i > 0 && shot.from > shots[i - 1]!.from) cutBreaks.add(shot.from)
  }
  let prev: { frame: number; shot: number; position: Vec3; dir: Vec3; fov: number } | null = null
  for (let frame = 0; frame < duration; frame++) {
    const index = Math.max(
      0,
      // Assembly camera bindings use inclusive frame endpoints (unlike camera.plan spans).
      shots.findIndex((s) => frame >= s.from && frame <= s.to)
    )
    const shot = shots[index]!
    const scale = scales[index]!.scale
    const pose = poseAt(shot, scale)
    const framing = opts.observed?.find(({ from, to }) => frame >= from && frame <= to)
    const target = framing?.center ?? [0, 0, 0]
    const magnitude = Math.hypot(...pose.position)
    let factor = 1
    if (framing) {
      const key = index + ':' + framing.from
      const distance = distances.get(key) ?? fitDistance(pose, framing, scale.framing)
      distances.set(key, distance)
      factor = distance / magnitude
    }
    const position: Vec3 = [
      target[0] + pose.position[0] * factor,
      target[1] + pose.position[1] * factor,
      target[2] + pose.position[2] * factor
    ]
    const dir: Vec3 = [-pose.position[0], -pose.position[1], -pose.position[2]]
    poses.push({ frame, position, target, fov: pose.fov, ...(pose.roll ? { roll: pose.roll } : {}) })
    frames.push({ frame, shot: index, position, target, fov: pose.fov })
    if (prev) {
      const shotChanged = prev.shot !== index
      const fovChanged = prev.fov !== pose.fov
      if (shotChanged) {
        cutBreaks.add(frame)
      } else {
        const dx = position[0] - prev.position[0]
        const dy = position[1] - prev.position[1]
        const dz = position[2] - prev.position[2]
        const linear = Math.hypot(dx, dy, dz) * fps
        const dot = dir[0] * prev.dir[0] + dir[1] * prev.dir[1] + dir[2] * prev.dir[2]
        const na = Math.hypot(dir[0], dir[1], dir[2])
        const nb = Math.hypot(prev.dir[0], prev.dir[1], prev.dir[2])
        const cos = na > 0 && nb > 0 ? Math.min(1, Math.max(-1, dot / (na * nb))) : 1
        const angularDeg = ((Math.acos(cos) * 180) / Math.PI) * fps
        speeds.push({ frame, shot: index, linear, angularDeg })
      }
      if (fovChanged) cutBreaks.add(frame)
    }
    prev = { frame, shot: index, position, dir, fov: pose.fov }
  }
  return {
    value: {
      unit: 'declared-scene-unit',
      frames,
      speeds,
      cutBreaks: [...cutBreaks].sort((a, b) => a - b),
      fovChanges: []
    },
    hostTrack: poses,
    shots: scales
  }
}

/** 只接完整且可直接出片的位置轨。不借组件机位填空，也不替匹配、跟踪或景深伪造结果。 */
export function hostPathTrack(
  intents: NonNullable<NonNullable<AssemblyDoc['camera']>['plan']>,
  bindings: NonNullable<AssemblyDoc['camera']>['shots'],
  value: CameraTrackValue,
  duration: number
): ShotPose[] | undefined {
  if (bindings.some((shot) => shot.scale !== undefined || shot.view !== undefined) || intents.matches?.length)
    return undefined
  let covered = 0
  for (const shot of intents.shots) {
    if (!shot.path || shot.lookAt?.kind !== 'point' || shot.dof || shot.span[0] !== covered || shot.span[1] <= covered)
      return undefined
    covered = shot.span[1]
  }
  if (covered < duration || value.frames.length !== duration) return undefined
  for (const { position, target, fov } of value.frames) {
    const length = Math.hypot(target[0] - position[0], target[1] - position[1], target[2] - position[2])
    if (!Number.isFinite(length) || length === 0 || !Number.isFinite(fov)) return undefined
  }
  return value.frames.map(({ frame, position, target, fov }) => ({ frame, position, target, fov }))
}
