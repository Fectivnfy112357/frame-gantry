/**
 * shapeSolve / figureSolve / cameraSolve —— 文档 → 中间表示（ResolvedLayer[]）。
 *
 * 只依赖几何 + 本文档类型，不碰渲染、不碰浏览器，所以 Node 侧与页面侧共用同一份求解。
 * 三条规则在这里兑现：层序全序、描边按格取整、同材质连续体的接缝描边可被压掉。
 */
import type { FigureDoc, ShapeDoc, ShapePartDoc, CameraPlan } from '../../schema/src/authoring-docs.ts'
import type { Polygon } from './geometry/path.ts'
import { pathToPolygon, transformPolygon } from './geometry/path.ts'
import { measure } from './geometry/measure.ts'
import { FormError } from './geometry/bezier.ts'
import type { Vec2 } from './geometry/vec.ts'
import { rigFromProportions } from './figure/rig.ts'
import { fk, degrees } from './figure/fk.ts'
import { attachTransform, type PartTransform } from './figure/attach.ts'
import { celRamp } from './shading/ramp.ts'
import { celShade } from './shading/shade.ts'
import { celOutline } from './shading/outline.ts'

/** 逐格光向分档的参数：渲染器拿它在每格上求 bias。 */
export interface LightingSpec {
  center: Vec2
  radius: number
  light: Vec2
  hi: number
  lo: number
  baseLevel: number
}

export interface ResolvedLayer {
  id: string
  /** 复合件：多个原子件可以声明同一个 unit，验收与诊断按单元聚合 */
  unit?: string
  role: string
  level: number
  polygon: Polygon
  outline?: { polygon: Polygon; role: string }
  /** 色区图层必须被部件轮廓裁剪 */
  clip?: Polygon
  /** 这些部件的填充压掉本层的接缝段（只对描边层有意义） */
  exclude?: Polygon[]
  /** 逐格分档光照；给了就忽略固定 level（按格心求 bias） */
  lighting?: LightingSpec
  /** 沿方向插值的档位渐变（音调源）：level = from → to 在包围盒上线性插值 */
  gradient?: { normal: [number, number]; from: number; to: number; bbox: { x: number; y: number; w: number; h: number } }
  /** 程序化场调制：把场值混进档位（形体明暗） */
  field?: { spec: import('../../schema/src/authoring-docs.ts').FieldSpec; mode: 'mix' | 'mul'; amount: number; maxLevel: number }
  /** 内缩环图层：polygon 为部件本身，环由渲染器用 coverage 差算出 */
  inset?: { widthCells: number; level: number }
  /** 形体光照（距离场）：渲染器用内部距离做 near→far 衰减 */
  formShade?: { radiusCells: number; near: number; far: number }
  /** 引擎推导的明暗场（形体 + 主光 + 走向），优先于 gradient / formShade */
  reliefField?: import('./tone.ts').ReliefField
  /** 格内渐变的另一端档位（作者声明 fill.altLevel） */
  altLevel?: number
  /** 该角色 ramp 的最大档号（音调直通时用来把 level 归一化到 0..1） */
  maxLevel?: number
  order: number
  from: string
}

export interface SolveQuery {
  frame: number
  pose?: string
  expression?: string
  light?: Vec2
  /** 每格 design 单位；描边宽度按它取整 */
  cell?: number
}

export interface SolveResult {
  layers: ResolvedLayer[]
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
  const cell = q.cell && q.cell > 0 ? q.cell : 4

  // 第一遍：所有部件的世界轮廓与变换。描边的 exclude 需要引用别的部件。
  const worlds = new Map<string, Polygon>()
  const transforms = new Map<string, PartTransform>()
  for (const part of parts) {
    const t = attachTransform(pose, part.bind)
    transforms.set(part.id, t)
    worlds.set(part.id, transformPolygon(partPolygon(part), { tx: t.tx, ty: t.ty, rot: t.rot, mirrorX: t.mirrorX }))
  }

  const layers: ResolvedLayer[] = []
  const ramps: Record<string, number> = {}
  const ordered = [...parts].sort((a, b) => a.order - b.order)
  for (const part of ordered) {
    const t = transforms.get(part.id) as PartTransform
    const world = worlds.get(part.id) as Polygon
    const roll = celRamp({ baseRole: part.fill.ramp, levels: 3 })
    ramps[part.fill.ramp] = roll.levels
    const baseLevel =
      part.fill.level === undefined || part.fill.level === 'auto' ? Math.floor(roll.levels / 2) : part.fill.level

    if (part.stroke) {
      const widthCells = Math.max(1, Math.round(part.stroke.width / cell))
      const outline = celOutline(world, {
        widthCells,
        cell,
        role: part.stroke.role,
        join: part.stroke.join,
        miterLimit: 3,
        light: [light.x, light.y],
        taper: part.stroke.taper ?? 1
      })
      // 同材质的部件之间不描边：只留整块的外轮廓。
      // 旧行为是每件各描一圈，叠起来墨占三成落格，画面对平；over 只是逐对接缝压制，
      // 压不住「头发前片/后片/发绺」这种同族堆叠。mode='manual' 回到旧行为。
      // 'material'（默认）：同 ramp 的邻居压掉本件描边；'silhouette'：任何其它部件都压掉，
      // 于是墨只落在整块的**外轮廓**上（部件内部的分界靠颜色对比，不靠墨）；'manual' 回到旧行为。
      const mode = part.stroke.mode ?? 'material'
      const suppress = mode === 'manual' ? [] : parts
        .filter((other) => other.id !== part.id && (mode === 'silhouette' || other.fill.ramp === part.fill.ramp))
        .map((other) => worlds.get(other.id))
        .filter((p): p is Polygon => p !== undefined)
      const sameRamp = suppress
      const overRefs = (part.stroke.over ?? [])
        .map((id) => worlds.get(id))
        .filter((p): p is Polygon => p !== undefined)
      const exclude = [...overRefs, ...sameRamp]
      layers.push({
        id: part.id + '.outline',
        role: outline.role,
        level: part.stroke.level ?? 0,
        polygon: outline.polygon,
        exclude: exclude.length > 0 ? exclude : undefined,
        order: part.order,
        from: label + ':' + part.id
      })
    }

    layers.push({
      id: part.id,
      role: part.fill.ramp,
      level: baseLevel,
      polygon: world,
      lighting: part.terminator
        ? terminatorFor(world, part, light, baseLevel)
        : undefined,
      gradient: part.fill.gradient
        ? {
            normal: part.fill.gradient.normal,
            from: part.fill.gradient.from,
            to: part.fill.gradient.to,
            bbox: measure(world).bbox
          }
        : undefined,
      maxLevel: roll.levels - 1,
      clip: part.clipShape ? pathToPolygon(part.clipShape.path) : part.clip ? worlds.get(part.clip) : undefined,
      exclude: mergePolys(part.subtract, part.subtractShapes, worlds),
      formShade: part.formShade,
      reliefField: part.relief
        ? {
            lo: part.relief.lo,
            hi: part.relief.hi,
            edgeWeight: part.relief.edgeWeight ?? 0.5,
            lightWeight: part.relief.lightWeight ?? 0.5,
            light: part.relief.light ?? [light.x, light.y],
            edgeCells: part.relief.edgeCells ?? 6,
            strand: part.relief.strand,
            rim: part.relief.rim,
            highlights: part.relief.highlights,
            heightWeight: part.relief.heightWeight,
            structures: part.structures,
            bbox: measure(world).bbox
          }
        : undefined,
      field: part.field
        ? {
            spec: part.field.spec,
            mode: part.field.mode ?? 'mix',
            amount: part.field.amount ?? 0.5,
            maxLevel: roll.levels - 1
          }
        : undefined,
      order: part.order,
      unit: part.unit,
      altLevel: part.fill.altLevel,
      from: label + ':' + part.id
    })

    if (part.insetShade) {
      layers.push({
        id: part.id + '.inset',
        role: part.fill.ramp,
        level: part.insetShade.level,
        polygon: world,
        inset: { widthCells: part.insetShade.widthCells, level: part.insetShade.level },
        order: part.order,
        from: label + ':' + part.id + ':inset'
      })
    }

    if (part.shade && part.shade.length > 0) {
      const center = measure(world).centroid
      const shaped = celShade({
        ramp: roll,
        center,
        light,
        regions: part.shade.map((r) => ({
          id: r.id,
          polygon: transformPolygon(pathToPolygon(r.path), { tx: t.tx, ty: t.ty, rot: t.rot, mirrorX: t.mirrorX }),
          baseLevel,
          bias: r.bias ?? 'auto'
        }))
      })
      for (const s of shaped) {
        if (s.level === baseLevel) continue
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
  // 同件多色带：按归一化位置把部件切成带，每带一个 clip 矩形 + 自己的 ramp。
  // 落点只有这一处：渲染侧仍按「一个图层一个色带」处理，不知道 bands 的存在。
  for (const part of ordered) {
    const bands = part.fill.bands
    if (!bands || bands.length === 0) continue
    const world = worlds.get(part.id) as Polygon
    const bbox = measure(world).bbox
    const axis = bands[0]?.axis ?? 'y'
    for (let i = 0; i < bands.length; i++) {
      const b = bands[i] as { ramp: string; from: number; to: number; axis?: 'x' | 'y' }
      const ax = b.axis ?? axis
      if (ax === 'r') {
        // 径向切分：clip = 到 to*R 的圆，exclude = 到 from*R 的圆 → 一个环。
        // 为什么需要：头发要「深底 + 紫灰中段 + 浅色发梢」，沿单一轴向切三刀都落在同一色相族里。
        const cx0 = bbox.x + bbox.w / 2
        const cy0 = bbox.y + bbox.h / 2
        const R = Math.max(bbox.w, bbox.h) / 2
        const ring = (rr: number): Polygon => {
          const pts: Array<{ x: number; y: number }> = []
          for (let k = 0; k < 48; k++) {
            const th = (k / 48) * Math.PI * 2
            pts.push({ x: cx0 + Math.cos(th) * rr, y: cy0 + Math.sin(th) * rr })
          }
          return { points: pts, closed: true }
        }
        const outer = ring(Math.max(0.001, R * b.to))
        const inner = b.from > 0 ? ring(Math.max(0.001, R * b.from)) : null
        layers.push({
          id: part.id + '.band' + String(i),
          role: b.ramp,
          level: part.fill.level === undefined || part.fill.level === 'auto' ? 0 : part.fill.level,
          polygon: world,
          clip: outer,
          exclude: inner ? [inner] : undefined,
          reliefField: reliefOf(part, world, light),
          order: part.order,
          unit: part.unit,
          from: label + ':' + part.id + ':band' + String(i)
        })
        continue
      }
      const lo = ax === 'x' ? bbox.x : bbox.y
      const hi = lo + (ax === 'x' ? bbox.w : bbox.h)
      const p0 = lo + (hi - lo) * b.from
      const p1 = lo + (hi - lo) * b.to
      const rect = ax === 'x'
        ? pathToPolygon('M ' + p0 + ' ' + bbox.y + ' L ' + p1 + ' ' + bbox.y + ' L ' + p1 + ' ' + (bbox.y + bbox.h) + ' L ' + p0 + ' ' + (bbox.y + bbox.h) + ' Z')
        : pathToPolygon('M ' + bbox.x + ' ' + p0 + ' L ' + (bbox.x + bbox.w) + ' ' + p0 + ' L ' + (bbox.x + bbox.w) + ' ' + p1 + ' L ' + bbox.x + ' ' + p1 + ' Z')
      layers.push({
        id: part.id + '.band' + String(i),
        role: b.ramp,
        level: part.fill.level === undefined || part.fill.level === 'auto' ? 0 : part.fill.level,
        polygon: world,
        clip: rect,
        reliefField: reliefOf(part, world, light),
        maxLevel: (part.fill.bandsStep ?? 1) > 0 ? 23 : 23,
        order: part.order,
        unit: part.unit,
        from: label + ':' + part.id + ':band' + String(i)
      })
    }
  }

  // 局部前后：把「这件在某个区域里压到指定部件之上」落成一条追加图层。
  // 全局 order 只能给一个全序，同一条头发在额头要在前、在肩后要在后——那需要按区域改前后。
  for (const part of ordered) {
    if (!part.frontIn) continue
    const target = ordered.find((p) => p.id === (part.frontIn as { over: string }).over)
    if (!target) {
      throw new FormError('E_SHAPE_FRONT_IN', 'part "' + part.id + '" declares frontIn.over="' + part.frontIn.over + '" which is not declared')
    }
    const world = worlds.get(part.id) as Polygon
    const lvl = part.fill.level === undefined || part.fill.level === 'auto' ? 1 : part.fill.level
    layers.push({
      id: part.id + '.front',
      role: part.fill.ramp,
      level: lvl,
      polygon: world,
      clip: pathToPolygon(part.frontIn.path),
      order: target.order + 0.5,
      unit: part.unit,
      from: label + ':' + part.id + ':front'
    })
  }
  // 按 order 排序：色带层/局部前后层是后追加的，必须回到它们自己的层序位置，
  // 否则会画在最后、把所有更早的部件盖掉（实测把脸/眼/嘴整个盖住）。
  layers.sort((a, b) => a.order - b.order)

  // 布尔引用必须先存在，否则静默变成「无掩码」——这正是 demo 里最常见的假绿
  for (const part of ordered) {
    for (const ref of [part.clip, ...(part.subtract ?? [])]) {
      if (ref !== undefined && !worlds.has(ref)) {
        throw new FormError('E_SHAPE_BOOLEAN_REF', 'part "' + part.id + '" refers to "' + ref + '" which is not declared')
      }
    }
  }
  return { layers, ramps, pose }
}

function terminatorFor(world: Polygon, part: ShapePartDoc, light: Vec2, baseLevel: number): LightingSpec {
  const m = measure(world)
  const spec = part.terminator ?? {}
  const radius = spec.radius ?? Math.max(m.bbox.w, m.bbox.h) / 2
  return {
    center: m.centroid,
    radius: radius > 0 ? radius : 1,
    light,
    hi: spec.hi ?? 0.3,
    lo: spec.lo ?? -0.35,
    baseLevel
  }
}

function reliefOf(part: ShapePartDoc, world: Polygon, light: Vec2) {
  if (!part.relief) return undefined
  return {
    lo: part.relief.lo,
    hi: part.relief.hi,
    edgeWeight: part.relief.edgeWeight ?? 0.5,
    lightWeight: part.relief.lightWeight ?? 0.5,
    light: part.relief.light ?? [light.x, light.y],
    edgeCells: part.relief.edgeCells ?? 6,
    strand: part.relief.strand,
    rim: part.relief.rim,
    highlights: part.relief.highlights,
    heightWeight: part.relief.heightWeight,
    structures: part.structures,
    bbox: measure(world).bbox
  }
}

function partPolygon(part: ShapePartDoc): Polygon {
  if ('path' in part.geometry) return pathToPolygon(part.geometry.path)
  throw new FormError('E_SHAPE_REF', 'geometry.ref is not resolved in this build (part "' + part.id + '")')
}

/** 布尔减的操作数：既有「引用别的部件」，也有「内联路径」。 */
function mergePolys(
  ids: readonly string[] | undefined,
  shapes: ReadonlyArray<{ path: string }> | undefined,
  worlds: Map<string, Polygon>
): Polygon[] | undefined {
  const out: Polygon[] = []
  for (const id of ids ?? []) {
    const p = worlds.get(id)
    if (p) out.push(p)
  }
  for (const s of shapes ?? []) out.push(pathToPolygon(s.path))
  return out.length > 0 ? out : undefined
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

export function cameraSolve(plan: CameraPlan, frame: number, q: { totalFrames?: number } = {}): CameraState {
  if (!Number.isInteger(frame) || frame < 0) throw new FormError('E_CAMERA_FRAME', 'frame must be a non-negative integer')
  const total = q.totalFrames && q.totalFrames > 0 ? q.totalFrames : 1
  const p = Math.min(1, Math.max(0, frame / Math.max(1, total - 1)))
  const from = plan.rig.from ?? plan.target
  const to = plan.rig.to ?? plan.target
  const position: [number, number] = [from[0] + (to[0] - from[0]) * p, from[1] + (to[1] - from[1]) * p]
  return { position, fov: plan.fov[0] + (plan.fov[1] - plan.fov[0]) * p, progress: p }
}
