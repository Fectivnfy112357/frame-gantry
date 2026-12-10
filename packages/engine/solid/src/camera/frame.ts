/**
 * 语义机位：内容只说景别、朝向、俯仰、焦段，相机位置与视锥由引擎算。
 *
 * 景别 → 主体占画幅比例；焦段 → 水平视场角（全画幅 36mm 基准）；
 * 朝向 → 相对主体正面方向的方位角；俯仰 → 视线相对水平面的角度（度）。
 * 这里不出现相机矩阵，渲染层拿到的是 eye / target / fov。
 */
import type { Bounds, Vec3 } from '../mesh/mesh.ts'
import type { Frame } from '../assembly/scene.ts'
import { boundsSize } from '../mesh/mesh.ts'

export type Shot = 'wide' | 'medium' | 'close'
export type From = 'front' | 'front-left' | 'front-right' | 'left' | 'right' | 'corner-left' | 'corner-right'

export interface CameraDoc {
  shot: Shot
  /** 主体：实例名（'store'）或锚点/插槽（'store.slots.signMount'） */
  subject: string
  /** 视线瞄准点：给锚点时按主体算距离、把视线对准这个点（构图靠它，不靠坐标） */
  aim?: string
  from?: From
  /** 机位高度：eye（1.62）/ low（0.85）/ high（2.8）/ 数值（米） */
  height?: 'eye' | 'low' | 'high' | number
  /** 俯仰（度）：负值俯视 */
  pitch?: number
  /** 焦段（mm，全画幅） */
  focal?: number
  /** 主体占画幅宽度的比例（景别默认值之上的微调） */
  fill?: number
  /** 方位角微调（度，叠加在 from 之上） */
  offset?: number
  /** 画幅（像素） */
  size?: [number, number]
}

export interface Camera {
  eye: Vec3
  target: Vec3
  /** 水平视场角（度） */
  fovX: number
  verticalFov: number
  focal: number
  width: number
  height: number
  near: number
  far: number
  /** 机位方位角（度，用于把「主光从哪来」换成世界方向） */
  azimuth: number
  shot: Shot
  distance: number
  subjectName: string
}

const SHOTS: Record<Shot, { fill: number; focal: number; aim: number }> = {
  wide: { fill: 0.58, focal: 24, aim: 0.42 },
  medium: { fill: 0.86, focal: 35, aim: 0.52 },
  close: { fill: 0.66, focal: 50, aim: 0.55 }
}

const FROM_ANGLE: Record<From, number> = {
  front: 0,
  'front-left': 34,
  'front-right': -34,
  left: 68,
  right: -68,
  'corner-left': 46,
  'corner-right': -46
}

const HEIGHT: Record<string, number> = { eye: 1.62, low: 0.86, high: 2.75 }

function rotY(p: Vec3, deg: number): Vec3 {
  const a = (deg * Math.PI) / 180
  const c = Math.cos(a), s = Math.sin(a)
  return [p[0] * c + p[2] * s, p[1], -p[0] * s + p[2] * c]
}

export function frameCamera(doc: CameraDoc, subject: { bounds?: Bounds; frame?: Frame }, aim?: Frame): Camera {
  const preset = SHOTS[doc.shot] ?? SHOTS.wide
  const fill = doc.fill ?? preset.fill
  const focal = doc.focal ?? preset.focal
  const [w, h] = doc.size ?? [1600, 900]
  const aspect = w / h
  const fovX = (2 * Math.atan(36 / (2 * focal)) * 180) / Math.PI
  const tanX = Math.tan((fovX * Math.PI) / 360)
  const tanY = tanX / aspect

  let center: Vec3
  let size: Vec3
  let facing: Vec3 = [0, 0, -1]
  if (subject.frame && !subject.bounds) {
    // 锚点/插槽：合成一个 1.4m 高的取景框，避免「对准一个点」时距离算不出来
    center = subject.frame.p
    size = [0.9, 1.4, 0.9]
    facing = subject.frame.dir
  } else if (subject.bounds) {
    const b = subject.bounds
    center = [(b.min[0] + b.max[0]) / 2, (b.min[1] + b.max[1]) / 2, (b.min[2] + b.max[2]) / 2]
    size = boundsSize(b)
    if (subject.frame) facing = subject.frame.dir
  } else {
    throw new Error('E_CAMERA_SUBJECT: subject "' + doc.subject + '" not found (no bounds and no frame)')
  }
  const camY = typeof doc.height === 'number' ? doc.height : HEIGHT[doc.height ?? 'eye']
  const distX = size[0] / (2 * fill * tanX)
  const distY = size[1] / (2 * fill * tanY)
  const distance = Math.max(distX, distY) * 1.04

  // 机位绕主体转：主体正面 dir，'front' 表示相机站在 dir 的反方向上（正对着看）
  // 机位方位：horizontal 从主体指向相机，'front' = 正对主体正面
  const base = Math.atan2(facing[0], facing[2]) * 180 / Math.PI
  const az = base + (FROM_ANGLE[doc.from ?? 'front'] ?? 0) + (doc.offset ?? 0)
  const horizontal: Vec3 = [Math.sin((az * Math.PI) / 180), 0, Math.cos((az * Math.PI) / 180)]
  const pitch = doc.pitch ?? (doc.shot === 'wide' ? -4 : -2)
  // 俯仰：正值为「视线抬高」，等效于把目标点按 tan(pitch)·距离 上移
  const aimLift = Math.tan((pitch * Math.PI) / 180) * distance * 0.32
  const dirToSubject: Vec3 = rotY([Math.cos(-pitch * Math.PI / 180) * -horizontal[0], Math.sin(pitch * Math.PI / 180), Math.cos(-pitch * Math.PI / 180) * -horizontal[2]], 0)
  const aimY = aim ? aim.p[1] : camY + (center[1] - camY) * preset.aim + aimLift
  if (aim) {
    center = [aim.p[0], center[1], aim.p[2]]
  }
  const eye: Vec3 = [center[0] + horizontal[0] * distance, camY, center[2] + horizontal[2] * distance]
  const target: Vec3 = [center[0], aimY, center[2]]
  void dirToSubject
  return {
    eye,
    target,
    fovX,
    verticalFov: (2 * Math.atan(tanY) * 180) / Math.PI,
    focal,
    width: w,
    height: h,
    near: 0.15,
    far: 400,
    azimuth: az,
    shot: doc.shot,
    distance,
    subjectName: doc.subject
  }
}
