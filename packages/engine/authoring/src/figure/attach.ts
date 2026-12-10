/**
 * figure.attach —— 把部件绑到关节/骨段。
 *
 * 部件几何写在自己的本地坐标里（原点在关节处，y 向下），attach 给出它在这一帧的世界变换。
 * 悬空绑定一律报 E_FIGURE_UNBOUND，不回落到根节点（回落会让「绑错名字」表现成「部件位置怪」）。
 */
import type { Vec2 } from '../geometry/vec.ts'
import { rotate } from '../geometry/vec.ts'
import type { Pose } from './fk.ts'
import { FormError } from '../geometry/bezier.ts'

export interface Bind {
  joint: string
  offset?: [number, number]
  rotation?: number
  /** 沿关节 x 轴镜像（左右对称体的唯一入口，不会改绕向语义） */
  mirror?: boolean
}

export interface PartTransform {
  tx: number
  ty: number
  rot: number
  mirrorX?: boolean
}

export function attachTransform(pose: Pose, bind: Bind | undefined, fallbackJoint = 'root'): PartTransform {
  const joint = bind?.joint ?? fallbackJoint
  const node = pose[joint]
  if (!node) throw new FormError('E_FIGURE_UNBOUND', 'part binds to unknown joint "' + joint + '"')
  const offset = bind?.offset ?? [0, 0]
  const rot = node.rot + (bind?.rotation ?? 0)
  const shifted = rotate({ x: offset[0], y: offset[1] }, node.rot)
  return { tx: node.pos.x + shifted.x, ty: node.pos.y + shifted.y, rot, mirrorX: bind?.mirror === true }
}

export function jointWorld(pose: Pose, id: string): Vec2 {
  const node = pose[id]
  if (!node) throw new FormError('E_FIGURE_UNBOUND', 'unknown joint "' + id + '"')
  return node.pos
}
