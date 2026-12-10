/**
 * 四个 solver：`shapeSolve` / `cameraSolve` / `stageAssemble` / `motionSolve`（设计 §6 的中层入口）。
 *
 * 它们不新增能力：每个 solver 只把同子目录的成员按**固定顺序**串起来（设计 §3.7.1 的求解顺序
 * 「节拍吸附 → 曲线求值 → 弹簧叠加 → 值域裁剪」就是这条规矩的例子）。串的顺序写在这里一次，
 * 组件与文档侧不许自己再串一遍——否则同一个文档会有两个结果。
 *
 * 分级（设计 §4）：L0 在 mount 期算一次（装配、单元、归属），L1 逐帧纯查询（相机、轨道值）。
 * solver 自身不缓存跨帧状态：乱序 seek 与顺序出帧必须得到同一个值。
 */
import { ease } from '@framegantry/det'
import type { FigureDoc, ShapeDoc } from '@framegantry/schema'
import { fail } from './errors.ts'
import { at, type Poly } from './types.ts'
import { pointInPoly } from './geometry/geom.ts'
import { cameraDof, cameraPath, cameraRig, type CameraState, type CameraKind, type Vec3 } from './motion/camera.ts'
import { animKey, type AnimInterp, type KeyFrame } from './motion/anim.ts'
import { celRamp } from './shading/ramp.ts'
import { geoModule, geoArray, type ModuleKind } from './geometry/module.ts'
import { lightRig } from './shading/material.ts'

/** 求解器接受的部件：schema 的 ShapePart + 作者面可选字段（unit / frontIn）。 */
export interface SolveShapePart {
  id: string
  contour: Array<{ x: number; y: number }>
  tone?: number[]
  arcLength?: number
  unit?: string
  frontIn?: { over: string; contour: Poly }
}

export interface SolveShapeDoc extends Omit<ShapeDoc, 'parts'> {
  parts: SolveShapePart[]
}

export interface SolveQuery {
  frame: number
  pose?: string
  expression?: string
  shapes?: Record<string, SolveShapeDoc>
}

export interface ResolvedLayer {
  id: string
  order: number
  contour: Poly
  tone: number[]
  levels: number
  role: string
  unit?: string
  clip?: Poly
}

export interface UnitReport {
  id: string
  cellCount: number
  cells: string[]
}

export interface ShapeSolveResult {
  kind: 'shape' | 'figure'
  levels: number
  layers: ResolvedLayer[]
  units: UnitReport[]
  /** 逐格归属：一个格只能有一个所有者（后写覆盖先写，与成像同一次判定）。 */
  owners: Array<{ cell: string; part: string }>
}

function cellKey(x: number, y: number): string {
  return Math.round(x) + ',' + Math.round(y)
}

function cellsOf(contour: Poly): string[] {
  const xs = contour.map((p) => p.x)
  const ys = contour.map((p) => p.y)
  const minX = Math.floor(Math.min(...xs))
  const maxX = Math.ceil(Math.max(...xs))
  const minY = Math.floor(Math.min(...ys))
  const maxY = Math.ceil(Math.max(...ys))
  const out: string[] = []
  for (let y = minY; y < maxY; y++) {
    for (let x = minX; x < maxX; x++) {
      const p = { x: x + 0.5, y: y + 0.5 }
      if (pointInPoly(p, contour)) out.push(cellKey(x, y))
    }
  }
  return out
}

export function shapeSolve(doc: SolveShapeDoc | FigureDoc, q: SolveQuery): ShapeSolveResult {
  if (typeof doc !== 'object' || doc === null) fail('E_AUTHORING_SOLVE_DOC', '/', 'expected a shape or figure doc')
  if (!Number.isFinite(q?.frame) || q.frame < 0)
    fail('E_AUTHORING_SOLVE_FRAME', '/frame', 'frame must be a non-negative number')

  if (doc.kind === 'figure') {
    const shapes = q.shapes ?? {}
    const layers: ResolvedLayer[] = []
    doc.parts.forEach((part) => {
      const shape = shapes[part.shape]
      if (!shape) fail('E_AUTHORING_SOLVE_DANGLING', '/parts', 'figure references unknown shape "' + part.shape + '"')
      if (shape.parts.length === 0)
        fail('E_AUTHORING_SOLVE_DANGLING', '/' + part.shape + '/parts', 'shape has no parts')
      const t = part.transform ?? [1, 0, 0, 1, 0, 0]
      // 一个 figure part 引用一个 shape；shape 的每个 part 都要解出来，否则「引用一件多层形状」会静默丢层
      shape.parts.forEach((src, i) => {
        const contour = src.contour.map((p) => ({
          x: t[0] * p.x + t[2] * p.y + t[4],
          y: t[1] * p.x + t[3] * p.y + t[5]
        }))
        layers.push({
          id: shape.parts.length === 1 ? part.id : part.id + '.' + i,
          order: part.layer,
          contour,
          tone: src.tone ?? [],
          levels: shape.levels ?? 4,
          role: 'base'
        })
      })
    })
    layers.sort((a, b) => a.order - b.order)
    const owners = new Map<string, string>()
    for (const layer of layers) for (const cell of cellsOf(layer.contour)) owners.set(cell, layer.id)
    return {
      kind: 'figure',
      levels: 4,
      layers,
      units: [],
      owners: [...owners.entries()].map(([cell, part]) => ({ cell, part }))
    }
  }

  const shapeDoc = doc as SolveShapeDoc
  const levels = shapeDoc.levels ?? 4
  const layers: ResolvedLayer[] = []
  for (const [index, part] of shapeDoc.parts.entries()) {
    if (!Array.isArray(part.contour) || part.contour.length < 3) {
      fail('E_AUTHORING_SOLVE_PART', '/parts/' + index + '/contour', 'part contour needs at least 3 points')
    }
    const tone = part.tone ?? []
    if (tone.length > levels)
      fail('E_AUTHORING_SOLVE_RAMP', '/parts/' + index + '/tone', 'tone has more steps than levels')
    const order = index
    layers.push({
      id: part.id,
      order,
      contour: part.contour,
      tone,
      levels,
      role: 'base',
      ...(part.unit ? { unit: part.unit } : {})
    })
    if (part.frontIn) {
      const target = shapeDoc.parts.find((p) => p.id === part.frontIn?.over)
      if (!target)
        fail(
          'E_AUTHORING_SOLVE_DANGLING',
          '/parts/' + index + '/frontIn/over',
          'unknown part "' + part.frontIn.over + '"'
        )
      const overIndex = shapeDoc.parts.indexOf(target)
      // 「局部前后」：同一件的裁剪层插到目标件之上半层（order + 0.5），不改变目标件本身
      layers.push({
        id: part.id + '.front',
        order: overIndex + 0.5,
        contour: part.frontIn.contour,
        tone,
        levels,
        role: 'front',
        clip: part.frontIn.contour
      })
    }
  }
  // 图层按 order 稳定排序：后追加的色带/前后层必须回到自己的层序位置（§3.13 的实测根因）
  layers.sort((a, b) => a.order - b.order)

  const owners = new Map<string, string>()
  for (const layer of layers) {
    if (layer.role === 'front' && layer.clip) {
      for (const cell of cellsOf(layer.clip)) owners.set(cell, layer.id)
      continue
    }
    for (const cell of cellsOf(layer.contour)) owners.set(cell, layer.id)
  }

  const unitCells = new Map<string, Set<string>>()
  for (const layer of layers) {
    if (!layer.unit) continue
    const set = unitCells.get(layer.unit) ?? new Set<string>()
    for (const cell of cellsOf(layer.contour)) set.add(cell)
    unitCells.set(layer.unit, set)
  }
  const units: UnitReport[] = [...unitCells.entries()].map(([id, set]) => ({
    id,
    cellCount: set.size,
    cells: [...set].sort()
  }))

  return {
    kind: 'shape',
    levels,
    layers,
    units,
    owners: [...owners.entries()].map(([cell, part]) => ({ cell, part }))
  }
}

export interface CameraShot {
  span: [number, number]
  rig: CameraKind
  path?: { points: Vec3[]; tension?: number; closed?: boolean }
  from?: number
  to?: number
  ease?: string
  lookAt?: { kind: 'point' | 'entity' | 'layer'; at: Vec3 }
  dof?: { focus: number; aperture: number; range: number }
}

export interface CameraPlan {
  id: string
  shots: CameraShot[]
  matches?: Array<{ after: number; mode: 'same-axis' | 'reverse' | 'cross' }>
}

export function cameraSolve(plan: CameraPlan, frame: number): CameraState & { frame: number; shot: number; s: number } {
  if (typeof plan !== 'object' || plan === null || !Array.isArray(plan.shots) || plan.shots.length === 0) {
    fail('E_AUTHORING_SOLVE_CAMERA', '/shots', 'camera plan needs at least one shot')
  }
  if (!Number.isFinite(frame) || frame < 0)
    fail('E_AUTHORING_SOLVE_FRAME', '/frame', 'frame must be a non-negative number')
  const shots = plan.shots
  let index = shots.findIndex((s) => frame >= s.span[0] && frame < s.span[1])
  if (index < 0) index = frame < (at(shots, 0).span[0] as number) ? 0 : shots.length - 1
  const shot = at(shots, index)
  const span = shot.span[1] - shot.span[0]
  const raw = span <= 0 ? 0 : (frame - shot.span[0]) / span
  const s = clamp01(shot.ease ? ease(shot.ease, clamp01(raw)) : clamp01(raw))

  if (shot.path) {
    const pose = cameraPath({
      spline: shot.path,
      lookAt: shot.lookAt ?? { kind: 'point', at: [0, 0, 0] },
      from: shot.from ?? 0,
      to: shot.to ?? 1,
      s
    })
    const state: CameraState = {
      kind: shot.rig,
      position: pose.position,
      target: pose.target,
      fov: 35,
      roll: pose.roll,
      up: [0, 1, 0]
    }
    if (shot.dof) cameraDof(shot.dof)
    return { ...state, frame, shot: index, s }
  }

  const target = shot.lookAt?.at ?? ([0, 0, 0] as Vec3)
  const state = cameraRig({ kind: shot.rig, target, distance: 6 })
  if (shot.dof) cameraDof(shot.dof)
  return { ...state, frame, shot: index, s }
}

function clamp01(v: number): number {
  return v < 0 ? 0 : v > 1 ? 1 : v
}

export interface StageDocLike {
  units?: string
  modules?: Array<{
    kind: ModuleKind
    params: Record<string, number>
    grid?: { cols: number; rows: number; spacing: [number, number] }
    openings?: Array<{ x: number; y: number; w: number; h: number }>
  }>
  instances?: Array<{
    count: number
    step: [number, number, number]
    kind?: 'linear' | 'ring'
    radius?: number
    origin?: [number, number, number]
  }>
  material?: { grade: string; base: string }
  lights?: { kind: string }
}

export function stageAssemble(stage: StageDocLike): {
  boxes: Array<{ kind: string; min: [number, number, number]; max: [number, number, number] }>
  instances: Array<{ translate: [number, number, number]; rotationY: number }>
  material: { grade: string; base: string } | null
  lights: unknown
} {
  if (typeof stage !== 'object' || stage === null) fail('E_AUTHORING_SOLVE_STAGE', '/', 'expected a stage doc')
  const boxes: Array<{ kind: string; min: [number, number, number]; max: [number, number, number] }> = []
  for (const module of stage.modules ?? []) {
    const built = geoModule(module)
    boxes.push(...built.boxes.map((b) => ({ kind: b.kind, min: b.min, max: b.max })))
  }
  const instances: Array<{ translate: [number, number, number]; rotationY: number }> = []
  for (const inst of stage.instances ?? []) instances.push(...geoArray(inst).transforms)
  const material = stage.material ? { grade: stage.material.grade, base: stage.material.base } : null
  let lights: unknown = null
  if (stage.lights) lights = lightRig({ kind: stage.lights.kind as never }).lights
  return { boxes, instances, material, lights }
}

export interface MotionTrack {
  target: string
  keys: KeyFrame[]
  interp?: AnimInterp
  spring?: { stiffness: number; damping: number; mass: number }
}

export interface MotionDoc {
  tracks: MotionTrack[]
  beats?: { bpm: number; offsetSeconds: number; snap: 'beat' | 'bar' | 'none' }
}

export function motionSolve(doc: MotionDoc, frame: number, fps = 24): Record<string, number> {
  if (typeof doc !== 'object' || doc === null || !Array.isArray(doc.tracks)) {
    fail('E_AUTHORING_SOLVE_MOTION', '/tracks', 'motion doc needs tracks[]')
  }
  if (!Number.isFinite(frame) || frame < 0)
    fail('E_AUTHORING_SOLVE_FRAME', '/frame', 'frame must be a non-negative number')
  if (!Number.isFinite(fps) || fps <= 0) fail('E_AUTHORING_SOLVE_FPS', '/fps', 'fps must be positive')

  // 求解顺序固定（§3.7.1）：节拍吸附 → 曲线求值 → 弹簧叠加 → 值域裁剪
  const beats = doc.beats
  const snapped = (keys: KeyFrame[]): KeyFrame[] => {
    if (!beats || beats.snap === 'none') return keys
    if (!Number.isFinite(beats.bpm) || beats.bpm <= 0)
      fail('E_AUTHORING_SOLVE_BEATS', '/beats/bpm', 'bpm must be positive')
    const framesPerBeat = (60 / beats.bpm) * fps
    const bar = beats.snap === 'bar' ? 4 : 1
    const offset = (beats.offsetSeconds ?? 0) * fps
    return keys.map((k) => {
      const unit = framesPerBeat * bar
      const snappedAt = Math.round((k.at - offset) / unit) * unit + offset
      return { ...k, at: snappedAt }
    })
  }

  const values: Record<string, number> = {}
  for (const [i, track] of doc.tracks.entries()) {
    if (typeof track.target !== 'string' || track.target.length === 0) {
      fail('E_AUTHORING_SOLVE_MOTION', '/tracks/' + i + '/target', 'track needs a non-empty target')
    }
    const keys = snapped(track.keys)
    const unique = new Map<number, KeyFrame>()
    for (const k of keys) unique.set(k.at, k)
    const ordered = [...unique.values()].sort((a, b) => a.at - b.at)
    const solved = animKey({ keys: ordered, at: frame, ...(track.interp ? { interp: track.interp } : {}) })
    let value = solved.value
    if (track.spring) {
      const { stiffness, damping } = track.spring
      if (!Number.isFinite(stiffness) || !Number.isFinite(damping) || stiffness <= 0 || damping < 0) {
        fail('E_AUTHORING_SOLVE_SPRING', '/tracks/' + i + '/spring', 'spring needs stiffness > 0 and damping >= 0')
      }
      // 弹簧叠加：以收到的值为目标、从 0 起振，用解析阻尼解在 t 处收敛
      const omega = Math.sqrt(stiffness)
      const zeta = damping / (2 * Math.sqrt(stiffness * (track.spring.mass ?? 1)))
      const t = Math.max(0, frame - (ordered[0]?.at ?? 0)) / fps
      const envelope = zeta < 1 ? Math.exp(-zeta * omega * t) : Math.exp(-omega * t)
      value = value * (1 - Math.cos(omega * t) * envelope)
    }
    values[track.target] = Math.min(1, Math.max(0, value))
  }
  return values
}

/** 色阶的装配入口：文档的 levels 走 cel.ramp，避免组件自己算档号。 */
export function shapeRamp(doc: SolveShapeDoc): { levels: number; steps: number[] } {
  return celRamp({ baseRole: 'base', levels: doc.levels ?? 4 })
}
