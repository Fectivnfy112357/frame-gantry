/**
 * shapeSolve / figureSolve / cameraSolve —— 文档 → 中间表示（ResolvedLayer[]）。
 *
 * 只依赖几何 + det + 本文档类型，不碰渲染、不碰浏览器：所以 Node 侧与页面侧能共用同一份求解。
 * 层序是全序（order 重复直接报错），因为并列会让绘制顺序退化成数组顺序。
 */
import type { FigureDoc, ShapeDoc, ShapePartDoc, CameraPlan } from '../../schema/src/authoring-docs.ts'
import type { Polygon } from './geometry/path.ts'
import { pathToPolygon, transformPolygon } from './geometry/path.ts'
import { measure } from './geometry/measure.ts'
import { FormError } from './geometry/bezier.ts'
import type { Vec2 } from './geometry/vec.ts'
import { rigFromProportions } from './figure/rig.ts'
import { fk, degrees } from './figure/fk.ts'
import { attachTransform } from './figure/attach.ts'
import { celRamp } from './shading/ramp.ts'
import { celShade } from './shading/shade.ts'
import { celOutline } from './shading/outline.ts'

export interface ResolvedLayer {
  id: string
  /** 语义色角色（palette 里的键） */
  role: string
  level: number
  polygon: Polygon
  outline?: { polygon: Polygon; role: string }
  /** 色区图层必须被部件轮廓裁剪（不裁就会溢到相邻部件上） */
  clip?: Polygon
  order: number
  /** 来源部件（排错用） */
  from: string
}

export interface SolveQuery {
  frame: number
  pose?: string
  expression?: string
  /** 虚拟光向，design-space 坐标；默认左上 */
  light?: Vec2
}

export interface SolveResult {
  layers: ResolvedLayer[]
  /** ramp 名 → 档数，供 checkDoc 与渲染期解析调色板 */
  ramps: Record<string, number>
  pose: Record<string, { pos: Vec2; rot: number }>
}

const DEFAULT_LIGHT: Vec2 = { x: -0.6, y: -0.8 }

export function figureSolve(doc: FigureDoc, q: SolveQuery): SolveResult {
  const rig = rigFromProportions({
    ...doc.rig.proportions,
    feet: { x: doc.rig.feet[0], y: doc.rig.feet[1] },
    totalHeight: doc.rig.totalHeight
  })
  const poseAngles = q.pose ? doc.poses?.[q.pose] : undefined
  if (q.pose && !poseAngles) {
    throw new FormError('E_FIGURE_POSE', 'pose "' + q.pose + '" is not declared in the doc')
  }
  const pose = fk(rig, degrees(poseAngles ?? {}))
  return solveParts(doc.parts, pose, q, 'figure')
}

export function shapeSolve(doc: ShapeDoc | FigureDoc, q: SolveQuery): SolveResult {
  if (doc.kind === 'figure') return figureSolve(doc, q)
  const root = { root: { pos: { x: 0, y: 0 }, rot: 0 } }
  return solveParts(doc.parts, root, q, 'shape')
}

function solveParts(
  parts: readonly ShapePartDoc[],
  pose: Record<string, { pos: Vec2; rot: number }>,
  q: SolveQuery,
  label: string
): SolveResult {
  assertTotalOrder(parts)
  const light = q.light ?? DEFAULT_LIGHT
  const layers: ResolvedLayer[] = []
  const ramps: Record<string, number> = {}
  const ordered = [...parts].sort((a, b) => a.order - b.order)
  for (const part of ordered) {
    const t = attachTransform(pose, part.bind)
    const local = partPolygon(part)
    const world = transformPolygon(local, { tx: t.tx, ty: t.ty, rot: t.rot })
    const roll = celRamp({ baseRole: part.fill.ramp, levels: 3 })
    ramps[part.fill.ramp] = roll.levels
    const baseLevel = part.fill.level === undefined || part.fill.level === 'auto' ? Math.floor(roll.levels / 2) : part.fill.level
    if (part.stroke) {
      const outline = celOutline(world, { width: part.stroke.width, role: part.stroke.role, join: part.stroke.join })
      layers.push({
        id: part.id + '.outline',
        role: outline.role,
        level: 0,
        polygon: outline.polygon,
        order: part.order,
        from: label + ':' + part.id
      })
    }
    layers.push({
      id: part.id,
      role: part.fill.ramp,
      level: baseLevel,
      polygon: world,
      order: part.order,
      from: label + ':' + part.id
    })
    if (part.shade && part.shade.length > 0) {
      const center = measure(world).centroid
      const shaped = celShade({
        ramp: roll,
        center,
        light,
        regions: part.shade.map((r) => ({
          id: r.id,
          polygon: transformPolygon(pathToPolygon(r.path), { tx: t.tx, ty: t.ty, rot: t.rot }),
          baseLevel,
          bias: r.bias ?? 'auto'
        }))
      })
      for (const s of shaped) {
        if (s.level === baseLevel) continue // 与基档相同就不产生新层，避免无谓重绘
        layers.push({
          id: part.id + '.' + s.id,
          role: part.fill.ramp,
          level: s.level,
          polygon: s.polygon,
          clip: world,
          order: part.order,
          from: label + ':' + part.id + ':' + s.id
        })
      }
    }
  }
  return { layers, ramps, pose }
}

function partPolygon(part: ShapePartDoc): Polygon {
  if ('path' in part.geometry) return pathToPolygon(part.geometry.path)
  throw new FormError('E_SHAPE_REF', 'geometry.ref is not resolved in this build (part "' + part.id + '")')
}

export function assertTotalOrder(parts: readonly ShapePartDoc[]): void {
  const seen = new Map<number, string>()
  for (const p of parts) {
    const prev = seen.get(p.order)
    if (prev !== undefined) {
      throw new FormError('E_SHAPE_ORDER', 'order ' + String(p.order) + ' is used by both "' + prev + '" and "' + p.id + '"')
    }
    seen.set(p.order, p.id)
  }
}

export interface CameraState {
  position: [number, number]
  fov: number
  progress: number
}

/** cameraSolve：L1 逐帧纯查询，O(1)、无表。 */
export function cameraSolve(plan: CameraPlan, frame: number, q: { totalFrames?: number } = {}): CameraState {
  if (!Number.isInteger(frame) || frame < 0) throw new FormError('E_CAMERA_FRAME', 'frame must be a non-negative integer')
  const total = q.totalFrames && q.totalFrames > 0 ? q.totalFrames : 1
  const p = Math.min(1, Math.max(0, frame / Math.max(1, total - 1)))
  const from = plan.rig.from ?? plan.target
  const to = plan.rig.to ?? plan.target
  const position: [number, number] = [
    from[0] + (to[0] - from[0]) * p,
    from[1] + (to[1] - from[1]) * p
  ]
  return { position, fov: plan.fov[0] + (plan.fov[1] - plan.fov[0]) * p, progress: p }
}
