/**
 * CameraDoc 的求解器。
 *
 * 它与 `cameraSolve`（镜头计划 CameraPlan → 逐帧状态）不是同一件事：
 *  - `cameraSolve` 解的是「一份计划里多条镜头按 span 切分」；
 *  - 本文件解的是「一份虚拟相机文档」：rig + target + damping + fov + shake。
 *
 * 分级：**L1 逐帧纯查询**（O(1)、无表），预算 4 ms〔建议值〕，超时即失败、不降级。
 *
 * 抖动的确定性：抖动量由 (源秒, seed) 决定的正弦叠加算出，不用 Math.random——
 * 同一文档两次出片必须逐位一致。缺 seed 的 shake 被 zod 拒。
 */
import type { CameraDoc } from '@framegantry/schema'
import { fail } from '../errors.ts'
import { bakeCapacity, checkL1Budget } from '../levels.ts'
import { cameraRig, type CameraState, type Vec3 } from './camera.ts'

export interface CameraDocQuery {
  frame: number
  fps?: number
  /** 目标覆盖（例如 plan 里实例的稳定 nodeId 解析出来的世界坐标） */
  target?: Vec3
  /** 片长；给了就把 fov 的 from→to 按它归一化（缺省 1 帧 = 直接取 from） */
  durationFrames?: number
}

export interface CameraDocState extends CameraState {
  frame: number
  /** 焦距的当前值（fov 在 [from, to] 上线性，shake 不作用于焦距） */
  fovCurrent: number
  /** 抖动带来的偏移（度），便于报告留痕 */
  shakeOffset: [number, number]
}

function checkFrame(doc: CameraDoc, q: CameraDocQuery) {
  if (doc?.kind !== 'camera-plan') fail('E_AUTHORING_CAMERA_DOC', '/', 'expected camera-plan')
  if (!Number.isFinite(q?.frame) || q.frame < 0)
    fail('E_AUTHORING_CAMERA_FRAME', '/frame', 'expected nonnegative frame')
  if (q.fps !== undefined && (!(q.fps > 0) || !Number.isFinite(q.fps)))
    fail('E_AUTHORING_CAMERA_FRAME', '/fps', 'expected positive finite fps')
  if (doc.damping && ![doc.damping.rotation, doc.damping.position].every((d) => Number.isFinite(d) && d >= 0 && d <= 1))
    fail('E_AUTHORING_CAMERA_DAMPING', '/damping', 'expected retention factors in [0,1]')
}

function point(p: Vec3, path: string): Vec3 {
  if (!Array.isArray(p) || p.length !== 3 || ![p[0], p[1], p[2]].every(Number.isFinite))
    fail('E_AUTHORING_CAMERA_TARGET', path, 'expected a finite world point')
  return [...p]
}

// 定点优先保留三轴世界坐标，环绕中心只决定机位，不改变视线目标。
function baseCamera(doc: CameraDoc, q: CameraDocQuery) {
  if (doc.target.kind === 'entity' && !q.target)
    fail('E_AUTHORING_CAMERA_TARGET', '/target', 'entity needs the resolved world position of ' + doc.target.nodeId)
  const target = point(q.target ?? doc.target.at ?? [0, 0, 0], '/target')
  const rig = doc.rig
  const [from, to] = doc.fov
  const [start, end] = doc.span ?? [0, q.durationFrames ?? 1]
  const progress = end <= start ? 0 : Math.min(1, Math.max(0, (q.frame - start) / (end - start)))
  const fov = from + (to - from) * progress
  const camera = cameraRig({
    kind: rig.kind === 'static' ? 'dolly' : rig.kind,
    target: rig.center ?? (rig.kind === 'static' ? (doc.target.at ?? [0, 0, 0]) : target),
    distance: rig.distance ?? 6,
    fov
  })
  if (rig.position) camera.position = point(rig.position, '/rig/position')
  else if (rig.height !== undefined) camera.position[1] = rig.height
  return { ...camera, target }
}

type Aim = { yaw: number; pitch: number }
function direction(position: Vec3, target: Vec3) {
  const x = target[0] - position[0],
    y = target[1] - position[1],
    z = target[2] - position[2]
  const distance = Math.hypot(x, y, z)
  if (!Number.isFinite(distance) || distance === 0)
    fail('E_AUTHORING_CAMERA_TARGET', '/target', 'expected a distinct target within range')
  return { yaw: Math.atan2(x, -z), pitch: Math.atan2(y, Math.hypot(x, z)), distance }
}

function pose(doc: CameraDoc, q: CameraDocQuery, previous?: { position: Vec3; aim: Aim }) {
  const base = baseCamera(doc, q)
  const position = base.position
  const keep = doc.damping?.position ?? 0
  if (previous && keep > 0) {
    for (let i = 0; i < 3; i++) position[i] = previous.position[i]! * keep + position[i]! * (1 - keep)
  }
  const { yaw, pitch, distance } = direction(position, base.target)
  const aim = { yaw, pitch }
  const turn = doc.damping?.rotation ?? 0
  if (previous && turn > 0) {
    const delta = previous.aim.yaw - yaw
    // 跨越 ±π 时沿短弧收敛，避免视角反向绕行一整圈。
    aim.yaw += turn * Math.atan2(Math.sin(delta), Math.cos(delta))
    aim.pitch += turn * (previous.aim.pitch - pitch)
  }
  const shakeOffset: [number, number] = [0, 0]
  if (doc.shake) {
    const { seed, frequency, amplitude } = doc.shake
    const phase = ((seed % 360) * Math.PI) / 180
    // 无时钟的旧单帧调用沿用原帧基；页面和准备入口均传项目时钟。
    const angle = 2 * Math.PI * frequency * (q.frame / (q.fps ?? 24))
    shakeOffset[0] = amplitude * Math.sin(angle + phase)
    shakeOffset[1] = amplitude * Math.sin(1.7 * angle + phase * 0.5)
  }
  // 抖动只旋转视线，且不反馈给下一帧的阻尼状态。
  const az = aim.yaw + (shakeOffset[0] * Math.PI) / 180
  const el = aim.pitch + (shakeOffset[1] * Math.PI) / 180
  const radius = distance * Math.cos(el)
  const target =
    az === yaw && el === pitch
      ? base.target
      : point(
          [
            position[0] + radius * Math.sin(az),
            position[1] + distance * Math.sin(el),
            position[2] - radius * Math.cos(az)
          ],
          '/target'
        )
  const state: CameraDocState = {
    ...base,
    position,
    target,
    up: Math.abs(Math.cos(el)) < 1e-12 ? [0, 0, 1] : [0, 1, 0],
    frame: q.frame,
    fovCurrent: base.fov,
    shakeOffset
  }
  return { state, aim, position }
}

export function solveCameraDoc(doc: CameraDoc, q: CameraDocQuery): CameraDocState {
  checkFrame(doc, q)
  if ((doc.damping?.position || doc.damping?.rotation) && q.frame !== (doc.span?.[0] ?? 0))
    fail('E_AUTHORING_CAMERA_HISTORY', '/damping', 'following a moving target requires a prepared camera track')
  return checkL1Budget('camera/' + doc.id, () => pose(doc, q).state)
}

export interface CameraTrackQuery {
  fps: number
  firstFrame: number
  targets: readonly Vec3[]
  cuts?: readonly number[]
  durationFrames?: number
  maxTableBytes?: number
}

/** 解算完整源轨迹再任意读段。技术分段不构成镜头切点。 */
export function prepareCameraTrack(doc: CameraDoc, q: CameraTrackQuery) {
  const { fps, firstFrame, targets } = q
  checkFrame(doc, { fps, frame: firstFrame })
  const cuts = new Set(q.cuts)
  if (
    !Number.isFinite(fps) ||
    !Number.isSafeInteger(firstFrame) ||
    !Array.isArray(targets) ||
    !targets.length ||
    !Number.isSafeInteger(firstFrame + targets.length) ||
    [...cuts].some((c) => !Number.isSafeInteger(c) || c < firstFrame || c >= firstFrame + targets.length)
  )
    fail(
      'E_AUTHORING_CAMERA_FRAME',
      '/targets',
      'expected an explicit fps, an integer origin, targets and in-range cuts'
    )
  if ((doc.damping?.position || doc.damping?.rotation) && firstFrame !== (doc.span?.[0] ?? 0) && !cuts.has(firstFrame))
    fail('E_AUTHORING_CAMERA_HISTORY', '/firstFrame', 'need the shot prefix or an explicit cut')
  const durationFrames = q.durationFrames ?? firstFrame + targets.length
  if (!Number.isSafeInteger(durationFrames) || durationFrames < firstFrame + targets.length)
    fail('E_AUTHORING_CAMERA_FRAME', '/durationFrames', 'need full source duration containing this window')
  // 固定数据只保留一份。每行含机位、视点、向上向量、视场角和双轴抖动。
  const stride = 12
  const length = targets.length
  const { bytes } = bakeCapacity({ id: doc.id, maxTableBytes: q.maxTableBytes }, length, stride)
  const table = new Float64Array(length * stride)
  const kind = doc.rig.kind === 'static' ? 'dolly' : doc.rig.kind
  let previous: ReturnType<typeof pose> | undefined
  for (let i = 0; i < targets.length; i++) {
    const frame = firstFrame + i
    const current = pose(
      doc,
      { frame, fps, durationFrames, target: point(targets[i]!, '/targets/' + i) },
      cuts.has(frame) ? undefined : previous
    )
    const { state } = current
    table.set([...state.position, ...state.target, ...state.up, state.fov, ...state.shakeOffset], i * stride)
    previous = current
  }
  return {
    bytes,
    at(frame: number): CameraDocState {
      const i = frame - firstFrame
      if (!Number.isSafeInteger(frame) || i < 0 || i >= length)
        fail('E_AUTHORING_CAMERA_FRAME', '/frame', 'outside prepared camera samples')
      let p = i * stride
      const triple = (): Vec3 => [table[p++]!, table[p++]!, table[p++]!]
      const position = triple(),
        target = triple(),
        up = triple()
      const fov = table[p++]!
      return {
        frame,
        kind,
        position,
        target,
        up,
        fov,
        fovCurrent: fov,
        roll: 0,
        shakeOffset: [table[p++]!, table[p++]!]
      }
    }
  }
}
