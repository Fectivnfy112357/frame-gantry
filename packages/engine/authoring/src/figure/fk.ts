/**
 * figure.fk —— 关节角 → 世界位姿（正向运动学）。
 *
 * 每条骨：世界位置 = 父世界位置 + rotate(本骨静态偏移, 父世界旋转)；世界旋转 = 父世界旋转 + 本骨角度。
 * 角度单位是弧度、以「父骨为 0」的局部角，所以整条链是逐级累加，不存在「改一处要重算全部绝对值」。
 */
import type { Vec2 } from '../geometry/vec.ts'
import { rotate } from '../geometry/vec.ts'
import type { Rig } from './rig.ts'
import { FormError } from '../geometry/bezier.ts'

export interface PoseNode {
  pos: Vec2
  /** 世界旋转（弧度） */
  rot: number
}

export type Pose = Record<string, PoseNode>

export type AngleTable = Record<string, number>

const DEG = Math.PI / 180

/** 角度表用「度」书写（作者友好），内部一律弧度。 */
export function degrees(table: Record<string, number>): AngleTable {
  const out: AngleTable = {}
  for (const [k, val] of Object.entries(table)) {
    if (!Number.isFinite(val)) throw new FormError('E_FIGURE_ANGLE', 'angle for ' + k + ' must be finite')
    if (Math.abs(val) > 360) throw new FormError('E_FIGURE_ANGLE', 'angle for ' + k + ' must be within ±360°, got ' + val)
    out[k] = val * DEG
  }
  return out
}

export function fk(rig: Rig, angles: AngleTable): Pose {
  const pose: Pose = {}
  const order = topoOrder(rig)
  for (const id of order) {
    const parent = rig.parents[id] ?? null
    const self = rig.joints[id] as Vec2
    const angle = angles[id] ?? 0
    if (parent === null) {
      pose[id] = { pos: { x: self.x, y: self.y }, rot: angle }
      continue
    }
    const parentPose = pose[parent]
    if (!parentPose) throw new FormError('E_FIGURE_PARENT', 'joint ' + id + ' has unvisited parent ' + parent)
    const parentJoint = rig.joints[parent] as Vec2
    const local = { x: self.x - parentJoint.x, y: self.y - parentJoint.y }
    const moved = rotate(local, parentPose.rot)
    pose[id] = { pos: { x: parentPose.pos.x + moved.x, y: parentPose.pos.y + moved.y }, rot: parentPose.rot + angle }
  }
  return pose
}

function topoOrder(rig: Rig): string[] {
  const out: string[] = []
  const seen = new Set<string>()
  const visit = (id: string): void => {
    if (seen.has(id)) return
    const parent = rig.parents[id] ?? null
    if (parent) visit(parent)
    seen.add(id)
    out.push(id)
  }
  for (const id of Object.keys(rig.parents)) visit(id)
  return out
}
