/** 组合顺序决定输出，例如运动先对齐节拍，再求曲线与弹簧叠加；输出不统一截断。组件按帧查询同一结果，不维护跨帧状态。 */
import { createDomainClock, ease, progressOf, type DomainClock } from '@framegantry/det'
import type { FigureDoc, MotionDoc, ShapeDoc } from '@framegantry/schema'
import { fail } from './errors.ts'
import { at, type Poly } from './types.ts'
import { pointInPoly } from './geometry/geom.ts'
import {
  cameraDof,
  prepareCameraPath,
  cameraRig,
  type CameraState,
  type CameraKind,
  type Vec3
} from './motion/camera.ts'
import { animKey, INTERPS, type AnimInterp, type KeyFrame } from './motion/anim.ts'
import { celRamp } from './shading/ramp.ts'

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
    layers.sort((a, b) => a.order - b.order || 0)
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

  // part id 必须唯一：重复 id 会让 `owners` 的归属在「后写覆盖先写」下不可判，这是输入错误不是取舍
  const ids = new Set<string>()
  shapeDoc.parts.forEach((part, i) => {
    if (typeof part.id !== 'string' || part.id.length === 0) {
      fail('E_AUTHORING_SOLVE_PART', '/parts/' + i + '/id', 'part needs a non-empty id')
    }
    if (ids.has(part.id))
      fail('E_AUTHORING_SOLVE_DUPLICATE', '/parts/' + i + '/id', 'duplicate part id "' + part.id + '"')
    ids.add(part.id)
  })

  // 层序由 `doc.layers` 声明（order 唯一）；没被任何层引用的部件退回数组下标。
  // 这是「图层按 order 排序」的来源：不是把数组顺序当 order，而是读作者声明。
  const declaredOrder = new Map<string, number>()
  const seenOrder = new Set<number>()
  ;(shapeDoc.layers ?? []).forEach((layer, i) => {
    if (seenOrder.has(layer.order)) {
      fail('E_AUTHORING_SOLVE_ORDER', '/layers/' + i + '/order', 'layer order ' + layer.order + ' is declared twice')
    }
    seenOrder.add(layer.order)
    layer.parts.forEach((id, k) => {
      if (!ids.has(id)) {
        fail('E_AUTHORING_SOLVE_DANGLING', '/layers/' + i + '/parts/' + k, 'layer references unknown part "' + id + '"')
      }
      declaredOrder.set(id, layer.order)
    })
  })

  for (const [index, part] of shapeDoc.parts.entries()) {
    if (!Array.isArray(part.contour) || part.contour.length < 3) {
      fail('E_AUTHORING_SOLVE_PART', '/parts/' + index + '/contour', 'part contour needs at least 3 points')
    }
    const tone = part.tone ?? []
    if (tone.length > levels)
      fail('E_AUTHORING_SOLVE_RAMP', '/parts/' + index + '/tone', 'tone has more steps than levels')
    const order = declaredOrder.get(part.id) ?? index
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
      const overOrder = declaredOrder.get(target.id) ?? shapeDoc.parts.indexOf(target)
      // 「局部前后」：同一件的裁剪层插到目标件之上半层（order + 0.5），不改变目标件本身
      layers.push({
        id: part.id + '.front',
        order: overOrder + 0.5,
        contour: part.frontIn.contour,
        tone,
        levels,
        role: 'front',
        clip: part.frontIn.contour
      })
    }
  }
  // 图层按 order 稳定排序：后追加的色带/前后层必须回到自己的层序位置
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

type CameraPlanSample = CameraState & {
  frame: number
  shot: number
  s: number
  depthOfField?: ReturnType<typeof cameraDof>
}

export function cameraSolve(plan: CameraPlan, frame: number): CameraPlanSample {
  return bindCameraPlan(plan)(frame)
}

/** A view sampler owns one prepared path per adopted shot, not one per seek. */
export function bindCameraPlan(plan: CameraPlan): (frame: number) => CameraPlanSample {
  if (typeof plan !== 'object' || plan === null || !Array.isArray(plan.shots) || plan.shots.length === 0) {
    fail('E_AUTHORING_SOLVE_CAMERA', '/shots', 'camera plan needs at least one shot')
  }
  const shots = structuredClone(plan.shots)
  const cameras = new Map<number, (s: number) => CameraState>()
  const depths = new Map<number, ReturnType<typeof cameraDof>>()
  return (frame) => {
    if (!Number.isFinite(frame) || frame < 0)
      fail('E_AUTHORING_SOLVE_FRAME', '/frame', 'frame must be a non-negative number')
    let index = shots.findIndex((shot) => frame >= shot.span[0] && frame < shot.span[1])
    if (index < 0) index = frame < at(shots, 0).span[0] ? 0 : shots.length - 1
    const shot = at(shots, index)
    let camera = cameras.get(index)
    if (!camera) {
      if (shot.dof) depths.set(index, cameraDof(shot.dof))
      if (shot.path) {
        const path = prepareCameraPath({
          spline: shot.path,
          lookAt: shot.lookAt ?? { kind: 'point', at: [0, 0, 0] },
          from: shot.from ?? 0,
          to: shot.to ?? 1
        })
        camera = (s) => {
          const pose = path(s)
          return {
            kind: shot.rig,
            position: pose.position,
            target: pose.target,
            fov: 35,
            roll: pose.roll,
            up: [0, 1, 0]
          }
        }
      } else {
        const state = cameraRig({ kind: shot.rig, target: shot.lookAt?.at ?? [0, 0, 0], distance: 6 })
        camera = () => ({ ...state, position: [...state.position], target: [...state.target], up: [...state.up] })
      }
      cameras.set(index, camera)
    }
    const progress = progressOf({ localFrame: frame - shot.span[0], validFrames: shot.span[1] - shot.span[0] })
    const s = shot.ease ? clamp01(ease(shot.ease, progress)) : progress
    const depth = depths.get(index)
    return { ...camera(s), frame, shot: index, s, ...(depth ? { depthOfField: { ...depth } } : {}) }
  }
}

function clamp01(v: number): number {
  return v < 0 ? 0 : v > 1 ? 1 : v
}

export interface MotionTrack {
  target: string
  keys: KeyFrame[]
  interp?: AnimInterp | NonNullable<MotionDoc['tracks'][number]['interp']>
  spring?: { stiffness: number; damping: number; mass?: number }
}

/**
 * 求解器接受的运动文档：**只要求 tracks/beats**（schema 的 `MotionDoc` 是它的超集，
 * 带 kind/id/schemaVersion/variants；传进来一样能用）。单独命名是为了不让「作者面文档」
 * 与「求解器入参」被读成同一份类型——前者有版本与变体，后者只关心轨道。
 */
export interface MotionDocLike {
  tracks: MotionTrack[]
  beats?: { bpm: number; offsetSeconds: number; snap: 'beat' | 'bar' | 'none' }
}

export type MotionTrackLike = MotionTrack

/** fps 必须来自项目时钟；不提供默认帧率，猜 24 会让同一份文档在别的工程里跑出另一条轨迹。 */
export function motionSolve(doc: MotionDocLike, input: DomainClock): Record<string, number> {
  const { fps, localFrame: frame } = createDomainClock(input)
  if (typeof doc !== 'object' || doc === null || !Array.isArray(doc.tracks)) {
    fail('E_AUTHORING_SOLVE_MOTION', '/tracks', 'motion doc needs tracks[]')
  }
  if (!Number.isFinite(frame) || frame < 0)
    fail('E_AUTHORING_SOLVE_FRAME', '/frame', 'frame must be a non-negative number')
  if (!Number.isFinite(fps) || fps <= 0) fail('E_AUTHORING_SOLVE_FPS', '/fps', 'fps must be positive')

  // 求解顺序固定：节拍吸附 → 曲线求值 → 弹簧叠加。
  // 资产声明的范围由资产校验负责；这里不是目标属性的写入者，不裁剪求解值。
  const beats = doc.beats
  const snapped = (keys: KeyFrame[], path: string): KeyFrame[] => {
    if (!beats || beats.snap === 'none') return keys
    if (beats.snap !== 'beat' && beats.snap !== 'bar')
      fail('E_AUTHORING_SOLVE_BEATS', '/beats/snap', 'expected beat, bar, or none')
    if (!Number.isFinite(beats.bpm) || beats.bpm <= 0)
      fail('E_AUTHORING_SOLVE_BEATS', '/beats/bpm', 'bpm must be positive')
    const framesPerBeat = (60 / beats.bpm) * fps
    const unit = framesPerBeat * (beats.snap === 'bar' ? 4 : 1)
    const offset = (beats.offsetSeconds ?? 0) * fps
    if (!Number.isFinite(unit) || unit <= 0)
      fail('E_AUTHORING_SOLVE_BEATS', '/beats/bpm', 'beat interval must be representable on the project clock')
    if (!Number.isFinite(offset))
      fail('E_AUTHORING_SOLVE_BEATS', '/beats/offsetSeconds', 'beat offset must be representable on the project clock')
    return keys.map((k, i) => {
      const snappedAt = Math.round((k.at - offset) / unit) * unit + offset
      if (!Number.isFinite(snappedAt))
        fail('E_AUTHORING_SOLVE_VALUE', path + '/keys/' + i + '/at', 'snapped frame is not finite')
      return { ...k, at: snappedAt }
    })
  }

  const values: Record<string, number> = {}
  for (const [i, track] of doc.tracks.entries()) {
    const path = '/tracks/' + i
    if (!track || typeof track !== 'object') fail('E_AUTHORING_SOLVE_MOTION', path, 'expected a scalar track')
    if (typeof track.target !== 'string' || track.target.length === 0)
      fail('E_AUTHORING_SOLVE_MOTION', path + '/target', 'track needs a non-empty target')
    if (!Array.isArray(track.keys) || !track.keys.length)
      fail('E_AUTHORING_SOLVE_MOTION', path + '/keys', 'expected nonempty scalar keyframes')
    for (const [index, key] of track.keys.entries()) {
      if (!key || !Number.isFinite(key.at) || !Number.isFinite(key.value))
        fail('E_AUTHORING_SOLVE_VALUE', path + '/keys/' + index, 'expected finite scalar keys')
    }
    const keys = snapped(track.keys, path)
    const unique = new Map<number, KeyFrame>()
    for (const k of keys) unique.set(k.at, k)
    const ordered = [...unique.values()].sort((a, b) => a.at - b.at)
    // The stored document's interpolation enum is a contract, not the low-level animKey enum.
    // Resolve it once here; authored smooth uses the existing non-overshooting scalar curve.
    const interp = track.interp === 'step' ? 'hold' : track.interp === 'smooth' ? 'monotone' : track.interp
    if (interp !== undefined && !INTERPS.includes(interp))
      fail('E_AUTHORING_ANIM_INTERP', path + '/interp', 'unknown motion interpolation')
    const solved = animKey({ keys: ordered, at: frame, ...(interp ? { interp } : {}) })
    let value = solved.value
    if (track.spring) {
      const { stiffness, damping, mass = 1 } = track.spring
      if (![stiffness, damping, mass].every(Number.isFinite) || stiffness <= 0 || damping < 0 || mass <= 0)
        fail(
          'E_AUTHORING_SOLVE_SPRING',
          path + '/spring',
          'spring needs positive stiffness and mass, and nonnegative damping'
        )
      // 弹簧叠加：以收到的值为目标、从 0 起振，用解析阻尼解在 t 处收敛
      const omega = Math.sqrt(stiffness)
      const zeta = damping / (2 * Math.sqrt(stiffness * mass))
      const t = Math.max(0, frame - (ordered[0]?.at ?? 0)) / fps
      const envelope = zeta < 1 ? Math.exp(-zeta * omega * t) : Math.exp(-omega * t)
      value = value * (1 - Math.cos(omega * t) * envelope)
    }
    if (!Number.isFinite(value)) fail('E_AUTHORING_SOLVE_VALUE', path, 'sample is not a finite scalar')
    Object.defineProperty(values, track.target, { value, enumerable: true, configurable: true, writable: true })
  }
  return values
}

/** 色阶的装配入口：文档的 levels 走 cel.ramp，避免组件自己算档号。 */
export function shapeRamp(doc: SolveShapeDoc): { levels: number; steps: number[] } {
  return celRamp({ baseRole: 'base', levels: doc.levels ?? 4 })
}
