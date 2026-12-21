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
import { authoring } from '@framegantry/authoring'
import { resolveScale, type ScaleSolution } from '@framegantry/authoring/internal'
import { fitObservedDistance, type ObservedShotFraming } from '@framegantry/scene3d/internal'
import type { AssemblyDoc } from '@framegantry/schema'
import type { CameraTrackValue, CameraFrameFact, CameraSpeedFact } from '@framegantry/schema/internal'

export type Vec3 = [number, number, number]
export const DEFAULT_SHOT_AZIMUTH = 25
export interface ShotPose {
  frame: number
  position: Vec3
  target: Vec3
  fov: number
  roll?: number
  depthOfField?: ReturnType<(typeof authoring)['camera.dof']>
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

export function solveShotTrack(
  doc: AssemblyDoc,
  opts: { frameHeightPx: number; observed?: ObservedShotFraming }
): ShotTrack | null {
  const shots = doc.camera?.shots ?? []
  if (shots.length === 0) return null
  const duration = doc.composition.durationFrames
  const completeScaleTrack = shots.every((shot) => shot.scale !== undefined)
  const constrained = shots.some((shot) => shot.view?.lock || shot.scale?.maxCrop !== undefined)
  if (
    constrained &&
    (!completeScaleTrack ||
      shots.some((shot, i) => shot.from !== (i === 0 ? 0 : shots[i - 1]!.to + 1)) ||
      shots.at(-1)!.to !== duration - 1)
  )
    throw new Error('E_DOMAIN_CAMERA_LOCK_VS_FRAMING: lock or crop requires a complete scale track')
  if (!completeScaleTrack) return null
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
    const lock = shot.view?.lock
    const framing = opts.observed?.find(({ from, to }) => frame >= from && frame <= to)
    const center: Vec3 = framing?.center ?? [0, 0, 0]
    const directionLength = lock?.direction ? Math.hypot(...lock.direction) : undefined
    const forward = lock?.direction?.map((v) => v / directionLength!) as Vec3 | undefined
    const offset = forward?.map((v) => -v * scale.distance) as Vec3 | undefined
    const radial = offset ?? pose.position
    const magnitude = Math.hypot(...radial)
    let factor = 1
    if (framing && !lock?.position) {
      const key = index + ':' + framing.from
      const distance =
        distances.get(key) ??
        fitObservedDistance({ ...pose, position: radial }, framing, scale.framing, (shot.scale?.maxCrop ?? 0) > 0)
      distances.set(key, distance)
      factor = distance / magnitude
    }
    const position: Vec3 = lock?.position ?? [
      center[0] + radial[0] * factor,
      center[1] + radial[1] * factor,
      center[2] + radial[2] * factor
    ]
    const target = (
      lock?.position && forward ? position.map((v, axis) => v + forward[axis]! * scale.distance) : center
    ) as Vec3
    const dir: Vec3 = lock
      ? [target[0] - position[0], target[1] - position[1], target[2] - position[2]]
      : [-pose.position[0], -pose.position[1], -pose.position[2]]
    if (lock && (!Number.isFinite(Math.hypot(...dir)) || Math.hypot(...dir) === 0))
      throw new Error(
        'E_DOMAIN_CAMERA_LOCK_VS_FRAMING: shot ' +
          index +
          ' camera position and viewing direction conflict with the framing target'
      )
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

/**
 * Two complete authored views are requirements, not a priority list. Prove
 * equality of the actual frame, including the whole range between film frames.
 * Target distance alone is not a camera difference when its bearing agrees.
 */
export function requireEquivalentCameraSources(
  bindings: ShotTrack,
  plan: NonNullable<NonNullable<AssemblyDoc['camera']>['plan']>,
  path: readonly ShotPose[] | undefined
) {
  function refuse(detail: string): never {
    throw new Error(
      'E_DOMAIN_CAMERA_TWO_SOURCES: /camera/shots (scale/view) and /camera/plan (' + plan.id + '): ' + detail
    )
  }
  if (plan.shots.some(({ dof }) => dof !== undefined)) refuse('authored focus is not produced by the scale/view track')
  if (!path || path.length !== bindings.hostTrack.length)
    return refuse('both views could not be proved on the same aperture')
  function direction(pose: ShotPose) {
    const delta = pose.target.map((value, i) => value - pose.position[i]!)
    const norm = Math.hypot(...delta)
    return Number.isFinite(norm) && norm > 0 ? { unit: delta.map((v) => v / norm), norm } : null
  }
  const angularTolerance = 32 * Number.EPSILON
  for (const { span, path: spline, from, to } of plan.shots) {
    // A path covering multiple frames can leave and return between equal
    // integer samples (e.g. a closed loop). A fixed path parameter, or a
    // one-frame span, is a constant view under the existing progress rule.
    if (spline && span[0] < path.length && span[1] - span[0] > 1 && (from ?? 0) !== (to ?? 1))
      refuse('cannot coalesce a continuously changing path at source frame ' + span[0])
  }
  for (const [i, a] of bindings.hostTrack.entries()) {
    const b = path[i]!
    const left = direction(a)
    const right = direction(b)
    if (!left || !right) return refuse('degenerate view at source frame ' + a.frame)
    // Bound floating loss by the local viewing baselines, not global origin.
    const positionTolerance = angularTolerance * Math.min(1, left.norm, right.norm)
    const roll = (((a.roll ?? 0) - (b.roll ?? 0)) * Math.PI) / 180
    if (
      a.frame !== b.frame ||
      a.fov !== b.fov ||
      !Number.isFinite(roll) ||
      a.position.some((p, axis) => Math.abs(p - b.position[axis]!) > positionTolerance) ||
      left.unit.some((v, axis) => Math.abs(v - right.unit[axis]!) > angularTolerance) ||
      Math.abs(Math.atan2(Math.sin(roll), Math.cos(roll))) > angularTolerance
    )
      refuse('different position, viewing direction, roll or field of view at source frame ' + a.frame)
  }
}

/** Only adopt complete, directly solvable views; an authored focus may not silently disappear. */
export function hostPathTrack(
  intents: NonNullable<NonNullable<AssemblyDoc['camera']>['plan']>,
  bindings: NonNullable<AssemblyDoc['camera']>['shots'],
  value: CameraTrackValue,
  duration: number
): ShotPose[] | undefined {
  const hasFocus = intents.shots.some((shot) => shot.dof !== undefined)
  function unavailable(reason: string): undefined {
    if (hasFocus) throw new Error('E_DOMAIN_CAMERA_FOCUS_SOURCE: ' + intents.id + ': ' + reason)
    return undefined
  }
  if (bindings.some((shot) => shot.scale !== undefined || shot.view !== undefined))
    return unavailable('scale/view bindings cannot share declared camera focus')
  if (intents.matches?.length) return unavailable('camera match constraints are not adopted')
  let covered = 0
  for (const [index, shot] of intents.shots.entries()) {
    if (hasFocus && shot.span[0] >= duration)
      return unavailable('cut at frame ' + shot.span[0] + ' lies outside the composition')
    if (shot.span[0] !== covered || shot.span[1] <= covered)
      return unavailable('shot ' + index + ' does not continue the active camera span')
    if (shot.lookAt && shot.lookAt.kind !== 'point')
      return unavailable('shot ' + index + ' requires an unadopted ' + shot.lookAt.kind + ' target')
    covered = shot.span[1]
  }
  if (covered < duration || value.frames.length !== duration)
    return unavailable('camera span does not cover the composition')
  for (const { frame, position, target, fov } of value.frames) {
    const length = Math.hypot(target[0] - position[0], target[1] - position[1], target[2] - position[2])
    if (!Number.isFinite(length) || length === 0 || !Number.isFinite(fov))
      return unavailable('camera view is invalid at frame ' + frame)
  }
  const depth = intents.shots.map((shot) =>
    shot.dof && 'focus' in shot.dof ? authoring['camera.dof'](shot.dof) : undefined
  )
  return value.frames.map(({ frame, shot, position, target, fov }) => ({
    frame,
    position,
    target,
    fov,
    ...(depth[shot] ? { depthOfField: depth[shot] } : {})
  }))
}
