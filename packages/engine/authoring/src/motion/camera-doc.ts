/**
 * CameraDoc 的求解器（D4；设计 §2.8.2 / §5.8 的 `solveCamera`）。
 *
 * 它与 `cameraSolve`（镜头计划 CameraPlan → 逐帧状态）不是同一件事：
 *  - `cameraSolve` 解的是「一份计划里多条镜头按 span 切分」；
 *  - 本文件解的是「一份虚拟相机文档」：rig + target + damping + fov + shake。
 *
 * 分级（D5）：**L1 逐帧纯查询**（O(1)、无表），预算 4 ms〔建议值〕，超时即失败、不降级。
 *
 * 抖动的确定性：抖动量由 (frame, seed) 决定的正弦叠加算出，不用 Math.random——
 * 同一文档两次出片必须逐位一致。缺 seed 的 shake 被 zod 拒（第二批留下的登记项，本批补齐）。
 */
import type { CameraDoc } from '@framegantry/schema'
import { fail } from '../errors.ts'
import { checkL1Budget } from '../levels.ts'
import { cameraRig, type CameraState, type Vec3 } from './camera.ts'

export interface CameraDocQuery {
  frame: number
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

/** 抖动：两个不同频率的正弦叠加，(frame, seed) 决定，纯函数。 */
function shakeAt(shake: CameraDoc['shake'], frame: number): [number, number] {
  if (!shake) return [0, 0]
  const phase = (shake.seed % 360) * (Math.PI / 180)
  const w = 2 * Math.PI * shake.frequency
  const t = frame / 24
  return [shake.amplitude * Math.sin(w * t + phase), shake.amplitude * Math.sin(w * t * 1.7 + phase * 0.5)]
}

export function solveCameraDoc(doc: CameraDoc, q: CameraDocQuery): CameraDocState {
  if (typeof doc !== 'object' || doc === null || doc.kind !== 'camera-plan') {
    fail('E_AUTHORING_CAMERA_DOC', '/', 'expected a camera doc (kind: "camera-plan")')
  }
  if (!Number.isFinite(q?.frame) || q.frame < 0) fail('E_AUTHORING_CAMERA_FRAME', '/frame', 'frame must be >= 0')
  const [fovFrom, fovTo] = doc.fov
  const span = doc.span ?? [0, q.durationFrames ?? 1]
  const spanEnd = span[1] - span[0]
  const progress = spanEnd <= 0 ? 0 : Math.min(1, Math.max(0, (q.frame - span[0]) / spanEnd))
  const fovCurrent = fovFrom + (fovTo - fovFrom) * progress

  const target: Vec3 = q.target ?? doc.target.at ?? [0, 0, 0]
  if (doc.target.kind === 'entity' && q.target === undefined) {
    fail(
      'E_AUTHORING_CAMERA_TARGET',
      '/target',
      'target.kind=entity needs the resolved world position of nodeId "' + String(doc.target.nodeId) + '"'
    )
  }

  const run = (): CameraDocState => {
    const rig = doc.rig
    // CAMERA_KINDS 里没有 'static'（相机骨架全是有位移的机位）。文档的 static 落成
    // 「固定距离的 dolly」——距离不变，等价于定点机位；这一点写在这里而不是改骨架的闭集。
    const kind = rig.kind === 'static' ? 'dolly' : rig.kind
    const base = cameraRig({
      kind,
      target,
      distance: rig.distance ?? 6,
      fov: fovCurrent,
      ...(rig.position ? { azimuth: Math.atan2(rig.position[0] - target[0], rig.position[2] - target[2]) } : {}),
      ...(rig.height !== undefined ? { elevation: (rig.height / (rig.distance ?? 6)) * 45 } : {})
    })
    const [sx, sy] = shakeAt(doc.shake, q.frame)
    // damping 只影响「跟随目标」的收敛速度：0 = 硬切（本帧直接到位），1 = 完全跟随上一帧。
    // 单帧查询没有上一帧，所以这里只把 damping 记成留痕位，不做跨帧状态（那会破坏乱序 seek）。
    void doc.damping
    const position: Vec3 = [base.position[0] + sx * 0.02, base.position[1] + sy * 0.02, base.position[2]]
    return {
      ...base,
      position,
      fov: fovCurrent,
      frame: q.frame,
      fovCurrent,
      shakeOffset: [sx, sy]
    }
  }

  return checkL1Budget('camera/' + doc.id, run)
}
