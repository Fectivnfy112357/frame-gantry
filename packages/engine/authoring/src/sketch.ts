/**
 * sketch —— 作者文档（**不含任何坐标**）→ 解算 → 诊断 → 多墨套印出图。
 *
 * 这是底层工具的装配点，本身不含新几何、不含新网点数学：
 *   一 相对定位  → layout/anchor.ts（命名锚点）+ layout/frame.ts（坐标系 / 命名单位 / 对齐到格）
 *   二 轮廓形体  → form/profile.ts（剖面，左右可不同）、form/taper.ts（两点束带）、
 *                  form/ribbon.ts（带宽度沿路径的线，S 形靠它）、form/shapes.ts（基础形）
 *   三 音调角色  → tone/roles.ts（角色 → 点径 + 内部连续过渡）
 *   四 诊断      → diagnose.ts（含按角色分档、遮挡按面积、空洞）
 * 文档级能力：groups（带参数复用）、order 相对引用、内联布尔操作数、inks（多墨套印）。
 * 出图复用既有链：shapeSolve → renderToneMap（音调直通）→ applyScreensTone（网点屏）→ encodePng。
 *
 * 为什么出图不调 sdk 的 renderFrames：那条路径要求画布尺寸是 cell 的整数倍（1191 % 10 ≠ 0），
 * 而网点屏本来就可以在非整数倍画布上按相位铺点。
 */
import { createHash } from 'node:crypto'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { PaletteDoc, ScreenDoc, ShapeDoc, ShapePartDoc } from '../../schema/src/authoring-docs.ts'
import { deriveAnchors, cellsOf } from './layout/anchor.ts'
import {
  at,
  canvasFrame,
  frameOfAnchors,
  lenToCells,
  measureLabel,
  resolveMeasure,
  type Frame,
  type MeasureContext,
  type MeasureSpec,
  type Pt
} from './layout/frame.ts'
import { pathToPolygon, checkClosed, mirrorPathX, remapPath, translatePath, type Polygon } from './geometry/path.ts'
import { measure } from './geometry/measure.ts'
import { profilePath, type ProfileSpec } from './form/profile.ts'
import { taperPath, type TaperSpec } from './form/taper.ts'
import { ribbonPath, type RibbonSpec } from './form/ribbon.ts'
import { ellipsePath, rrectPath, polygonPath } from './form/shapes.ts'
import {
  assignRoles,
  gridAdjacency,
  gridCanvas,
  ROLE_CENTERS_NORM,
  roleIndex,
  TONE_ROLES,
  type AdjacencyPair,
  type DotScale,
  type RoleAssignment,
  type ToneAdjustment,
  type ToneRole
} from './tone/roles.ts'
import { diagnose, diagnoseTone, type Diagnostic } from './diagnose.ts'
import { shapeSolve } from './solve.ts'
import { coverageOf, cellMask } from './rasterize/gridfill.ts'
import { offsetPolygon } from './geometry/offset.ts'
import { renderToneMap } from './tone.ts'
import { encodePng } from './rasterize/png.ts'
import { parseHex } from './shading/palette.ts'
import { applyScreensTone, createImage, expandScreenDoc, toneFromRadiusNorm, toneToRadiusNorm, type RasterImage } from '../../raster/src/index.ts'

// ---------------------------------------------------------------- 作者文档

export type ShapeSpec =
  | ProfileSpec
  | TaperSpec
  | RibbonSpec
  | { kind: 'ellipse'; frame: string; u: number; v: number; rx: MeasureSpec; ry: MeasureSpec }
  | { kind: 'rrect'; frame: string; u: number; v: number; w: MeasureSpec; h: MeasureSpec; r: MeasureSpec }
  | { kind: 'polygon'; pts: Pt[] }

/** 一张墨：颜色 + 网角 + 点径区间。多张墨按数组顺序套印，纸色由 doc.paper 铺一次。 */
export interface SketchInkDef {
  id: string
  /** 墨色 #rrggbb */
  color: string
  /** 网角（度）：多墨套印靠角度分开，避免同一套网格叠出大块摩尔纹 */
  angle?: number
  mapping?: 'ink' | 'area' | 'radius'
  radius?: { min: number; max: number }
  /** screen = 点径 ∝ 明度；inverse = 点径 ∝ 1−明度（浅纸 + 深墨用它） */
  polarity?: 'screen' | 'inverse'
}

/** 顺序：直接给数，或「在谁之后 / 在谁之前」。后者不需要作者自己算魔法数字。 */
export type OrderSpec = number | { after?: string | string[]; before?: string | string[] }

export interface SketchPart {
  id: string
  /** 音调角色（三）：决定点径档位与内部过渡幅度 */
  tone: ToneRole
  /** 用哪张墨（四）。缺省取 inks[0] */
  ink?: string
  /** 层序：数或相对引用 */
  order?: OrderSpec
  shape: ShapeSpec
  /** 内部过渡幅度倍数（1 = 引擎默认满窗口；0 = 平涂） */
  relief?: number
  /** 材质走向：strand = 沿长轴的条纹（头发、布纹） */
  grain?: 'strand'
  /**
   * 件内结构：凸/凹/脊/沟/褶 + 相对量。作者用结构名词写，引擎把它变成高度场，
   * 件内因此有分区；同一套词对躯干、发束都成立，不新增类型也不新增参数。
   *
   * 五个字段都有消费方：kind 决定高低符号（凹/沟为负）与折线（褶走 sharp=1）；
   * at/to 给位置或走向（脊/沟必须有 to）；r 是影响半径；h 是无量纲幅度（1 ≈ 与形体项同高）；
   * sharp 给其他名词可选的圆滑/折线之分（2 圆滑、1 折线）。
   */
  structures?: Array<{
    kind: 'bump' | 'dent' | 'ridge' | 'groove' | 'fold'
    at: Pt
    to?: Pt
    r: MeasureSpec
    h: number
    sharp?: number
  }>
  /**
   * 材质类别：'line' = 线（五官、描边、发丝）。引擎据此决定是否跨版擦除：
   * 暗底（点越亮）时线要从亮版里挖出缝，亮底时线自己画实线。作者只声明「这是线」。
   */
  material?: 'line' | 'area'
  /** 对称：true = 沿 shape 所在 frame 的竖直中线镜像；{about} = 沿给定点的竖轴 */
  mirror?: true | { about: Pt }
  /** 绕一个点旋转整个部件（度） */
  rotate?: { about: Pt; deg: number }
  /** 沿直线阵列 */
  repeat?: { count: number; from: Pt; to: Pt; rotate?: number }
  /** 布尔交/减：可以引用别的部件 id，也可以给内联形状（不需要造一件假部件） */
  clipTo?: string | ShapeSpec
  subtract?: Array<string | ShapeSpec>
  /** 描边：宽度用 MeasureSpec（建议 {cells:n}），颜色走 ink 角色 */
  stroke?: { width: MeasureSpec; tone?: ToneRole }
}

/**
 * 带参数的部件组：组内部件用 '#' 前缀引用同组部件（帧、布尔、层序都适用）。
 * 参数引用三种写法：{p:'x'} 数值、{p:'x', k:0.72} 数值乘系数、{s:'x'} 字符串。
 */
export interface GroupDef {
  params: Record<string, number | string>
  parts: SketchPart[]
}

/** 在 parts 数组里占一项：展开成 as.<组内部件 id> 的一组部件。 */
export interface GroupUse {
  use: string
  as: string
  params?: Record<string, number | string>
}

export interface SketchDoc {
  kind: 'sketch'
  schemaVersion: 1
  id: string
  canvas: { width: number; height: number }
  /** 网点间距（输出像素） */
  pitch: number
  /** 纸色：整幅先铺一次 */
  paper: string
  /**
   * 纸墨关系（意图）：noir = 暗底亮点（点越大越亮）；light = 浅纸暗点（点越大越暗）。
   * 极性由它推出来，作者不写 polarity。
   */
  intent?: 'noir' | 'light'
  /** 量程目标（缺省 = 参考图实测值）；引擎按它自动定标点径 */
  targets?: { medianDotPx?: number; p5?: number; p95?: number }
  /** 墨：按数组顺序套印 */
  inks: SketchInkDef[]
  /** 光向（指向光源） */
  light: [number, number]
  /** 命名单位 */
  units?: Record<string, { of: string; dim: 'w' | 'h' }>
  /** 最小特征尺度（格），默认 2；墨线/高光自动降一档 */
  minCells?: number
  /** 相邻同墨部位的点径差下限（像素），默认 pitch × 0.05 */
  minDotDeltaPx?: number
  /** 长度对齐到格（默认开） */
  snap?: { sizes?: 'cell' | 'none' }
  /** 兼容单屏写法（旧文档）：没有 inks 时从这里推一张墨 + 纸色 */
  screen?: ScreenDoc
  groups?: Record<string, GroupDef>
  parts: Array<SketchPart | GroupUse>
  baseTone?: number
}

// ---------------------------------------------------------------- 文档归一与校验

/** 旧写法（单屏 screen）→ 新写法（paper + inks 一张墨）。两者渲染等价。 */
export function normalizeSketch(doc: SketchDoc): SketchDoc & { pitch: number; paper: string; inks: SketchInkDef[] } {
  const pitch = doc.pitch ?? doc.screen?.pitch
  if (!(pitch > 0)) throw new Error('E_SKETCH_DOC: needs pitch > 0')
  if (doc.inks && doc.inks.length > 0) {
    return { ...doc, pitch, paper: doc.paper ?? '#000000', inks: doc.inks }
  }
  const region = doc.screen?.regions?.[0]
  if (!region) throw new Error('E_SKETCH_DOC: needs inks[] or screen.regions[0]')
  return {
    ...doc,
    pitch,
    paper: doc.paper ?? region.ground,
    inks: [
      {
        id: region.id ?? 'main',
        color: region.ink,
        angle: doc.screen?.angle ?? 0,
        mapping: region.mapping ?? 'area',
        radius: region.radius ?? { min: 0, max: 0.5 },
        polarity: region.polarity ?? 'screen'
      }
    ]
  }
}

const EPS = 1e-9

/**
 * 件内结构的名词 → 高度符号。凹/沟自动为负，凸/脊为正，褶（折线）保留作者给的符号。
 * 这样作者写名词就够，不必自己记住负号；也是 kind 这个字段的消费方。
 */
const STRUCTURE_SIGN: Record<string, number> = { bump: 1, ridge: 1, dent: -1, groove: -1, fold: 0 }

/**
 * 明暗窗口半宽（点径 / pitch）。0.155 × pitch 10 ≈ 1.55px，
 * 一件内部的点径跨度约 3.1px —— 参考图一块脸从 ~3.8px 走到 ~0.6px 就是这个量级。
 * 这是**引擎常量**：作者面不出现它，也不出现基准档；角色只决定窗口中心。
 */
const RELIEF_WINDOW = 0.22

/** 参考图实测的量程目标（只作为默认值；不是拟合，是区间） */
const DEFAULT_TARGETS = { medianDotPx: 1.95, p5: 0.06, p95: 0.54 }

/** 平涂角色：线/高光内部没有明暗可言，给了也是噪声 */
const FLAT_ROLES: ReadonlySet<string> = new Set(['ink', 'highlight'])

function assertSketchDoc(doc: SketchDoc): void {
  const errs: string[] = []
  if (doc?.kind !== 'sketch') errs.push('kind must be "sketch"')
  if (doc?.schemaVersion !== 1) errs.push('schemaVersion must be 1')
  if (!doc?.canvas || !(doc.canvas.width > 0) || !(doc.canvas.height > 0)) errs.push('canvas needs positive width/height')
  if (!Array.isArray(doc?.parts) || doc.parts.length === 0) errs.push('parts must be a non-empty array')
  if (!doc?.light || !(Math.hypot(doc.light[0], doc.light[1]) > EPS)) errs.push('light must be a non-zero vector')
  for (const r of doc?.screen?.regions ?? []) {
    if (r.tone) errs.push('screen.regions[].tone 重映射与音调角色的解析式不能同时用')
  }
  if (doc?.screen?.curve && ((doc.screen.curve.gamma ?? 1) !== 1 || (doc.screen.curve.contrast ?? 1) !== 1)) {
    errs.push('screen.curve 必须是恒等（gamma=1, contrast=1）')
  }
  const ids = new Set<string>()
  const walk = (parts: readonly SketchPart[], prefix: string): void => {
    for (const p of parts) {
      const id = prefix ? prefix + '.' + p.id : p.id
      if (ids.has(id)) errs.push('duplicate part id "' + id + '"')
      ids.add(id)
      if (!(TONE_ROLES as readonly string[]).includes(p.tone)) {
        errs.push('part "' + id + '" tone must be one of ' + TONE_ROLES.join('|') + ', got ' + String(p.tone))
      }
      const frameOfSpec = (s: ShapeSpec): string | null => (s && typeof s === 'object' && 'frame' in s ? (s as { frame: string }).frame : null)
      const f = frameOfSpec(p.shape)
      if (f && f !== 'canvas' && !f.startsWith('#')) {
        // 不在这里判「是否已声明」：组展开与声明顺序会让它误判，解析期给出更准的错误
      }
    }
  }
  const direct: SketchPart[] = []
  for (const entry of doc?.parts ?? []) {
    if ('use' in entry) {
      const g = doc?.groups?.[entry.use]
      if (!g) errs.push('unknown group "' + entry.use + '"')
      else walk(g.parts, entry.as)
    } else direct.push(entry)
  }
  walk(direct, '')
  if (errs.length > 0) throw new Error('E_SKETCH_DOC: ' + errs.join('; '))
}

// ---------------------------------------------------------------- 部件组（带参数复用）

/** 把 { p: 'name' } 递归替换成参数值。参数只能进数值位，不能进字符串位。 */
function subst(value: unknown, params: Record<string, number | string>): unknown {
  if (Array.isArray(value)) return value.map((v) => subst(v, params))
  if (value && typeof value === 'object') {
    const o = value as Record<string, unknown>
    if (typeof o.s === 'string') {
      const k = o.s
      if (!(k in params) || typeof params[k] !== 'string') throw new Error('E_SKETCH_GROUP_PARAM: unknown string param "' + k + '"')
      return params[k]
    }
    if (typeof o.p === 'string') {
      const k = o.p
      if (!(k in params) || typeof params[k] !== 'number') throw new Error('E_SKETCH_GROUP_PARAM: unknown param "' + k + '"')
      return (params[k] as number) * (typeof o.k === 'number' ? o.k : 1)
    }
    const out: Record<string, unknown> = {}
    for (const [k, v] of Object.entries(o)) out[k] = subst(v, params)
    return out
  }
  return value
}

/** 组内引用：任何以 '#' 开头的字符串 = 同组的某个部件（帧、布尔 id、层序引用都适用一条规则）。 */
function prefixLocal(value: unknown, as: string): unknown {
  if (typeof value === 'string') return value.startsWith('#') ? as + '.' + value.slice(1) : value
  if (Array.isArray(value)) return value.map((v) => prefixLocal(v, as))
  if (value && typeof value === 'object') {
    const out: Record<string, unknown> = {}
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) out[k] = prefixLocal(v, as)
    return out
  }
  return value
}

export function expandGroups(doc: SketchDoc): SketchPart[] {
  const groups = doc.groups ?? {}
  const out: SketchPart[] = []
  for (const entry of doc.parts) {
    if (!('use' in entry)) {
      out.push(entry as SketchPart)
      continue
    }
    const use = entry as GroupUse
    const g = groups[use.use]
    if (!g) throw new Error('E_SKETCH_GROUP: unknown group "' + use.use + '"')
    const params = { ...g.params, ...(use.params ?? {}) }
    for (const gp of g.parts) {
      const withParams = subst(gp, params) as SketchPart
      const local = prefixLocal(withParams, use.as) as SketchPart
      out.push({ ...local, id: use.as + '.' + gp.id })
    }
  }
  return out
}

// ---------------------------------------------------------------- 层序（相对引用）

function asList(x: string | string[] | undefined): string[] {
  if (x === undefined) return []
  return Array.isArray(x) ? x : [x]
}

/**
 * 层序：数字照旧；{after/before} 走拓扑排序，作者不需要算魔法数字。
 * 优先级 = 数字 order（没给则按下标 ×10），所以「声明顺序」仍然是默认的绘制顺序。
 */
export function resolveOrders(parts: readonly SketchPart[]): Map<string, number> {
  const idx = new Map(parts.map((p, i) => [p.id, i] as [string, number]))
  const prio = new Map<string, number>()
  for (let i = 0; i < parts.length; i++) {
    const p = parts[i] as SketchPart
    prio.set(p.id, typeof p.order === 'number' ? p.order : i * 10)
  }
  const adj = new Map<string, Set<string>>()
  const indeg = new Map<string, number>()
  for (const p of parts) {
    adj.set(p.id, new Set())
    indeg.set(p.id, 0)
  }
  const addEdge = (a: string, b: string): void => {
    if (!idx.has(a)) throw new Error('E_SKETCH_ORDER: order ref "' + a + '" is not a declared part')
    if (!idx.has(b)) throw new Error('E_SKETCH_ORDER: order ref "' + b + '" is not a declared part')
    const set = adj.get(a) as Set<string>
    if (set.has(b)) return
    set.add(b)
    indeg.set(b, (indeg.get(b) as number) + 1)
  }
  for (const p of parts) {
    const o = p.order
    if (!o || typeof o === 'number') continue
    for (const dep of asList(o.after)) addEdge(dep, p.id)
    for (const dep of asList(o.before)) addEdge(p.id, dep)
  }
  const rank = new Map<string, number>()
  const done = new Set<string>()
  while (done.size < parts.length) {
    let pick: string | null = null
    let pickPrio = Infinity
    for (const p of parts) {
      if (done.has(p.id) || (indeg.get(p.id) as number) > 0) continue
      const pr = prio.get(p.id) as number
      if (pr < pickPrio) {
        pickPrio = pr
        pick = p.id
      }
    }
    if (pick === null) {
      const left = parts.filter((p) => !done.has(p.id)).map((p) => p.id)
      throw new Error('E_SKETCH_ORDER: cyclic order constraints among ' + left.join(', '))
    }
    done.add(pick)
    rank.set(pick, done.size - 1)
    for (const nxt of adj.get(pick) as Set<string>) indeg.set(nxt, (indeg.get(nxt) as number) - 1)
  }
  return rank
}

// ---------------------------------------------------------------- 几何

function sizeHintOf(spec: ShapeSpec, ctx: MeasureContext): string {
  if (spec.kind === 'taper') return 'min(' + measureLabel(spec.w0) + ', ' + measureLabel(spec.w1) + ')'
  if (spec.kind === 'ribbon') {
    const w = Array.isArray(spec.widths) ? spec.widths : [spec.widths]
    return 'ribbon 最窄 ' + w.map((x) => measureLabel(x)).join(' / ')
  }
  if (spec.kind === 'ellipse') return '2 × ' + measureLabel(spec.ry)
  if (spec.kind === 'rrect') return 'min(' + measureLabel(spec.w) + ', ' + measureLabel(spec.h) + ')'
  if (spec.kind === 'profile') return 'profile 半宽最大值 × ' + spec.frame + '.w'
  return '多边形顶点'
}

function frameOf(id: string, frames: Map<string, Frame>): Frame {
  const f = frames.get(id)
  if (!f) throw new Error('E_SKETCH_FRAME: frame "' + id + '" is not declared (frames are the bounding boxes of earlier parts, plus "canvas")')
  return f
}

function resolvePt(p: Pt, frames: Map<string, Frame>): { x: number; y: number } {
  return at(frameOf(p.frame, frames), p.u, p.v)
}

function resolveGeometry(spec: ShapeSpec, frames: Map<string, Frame>, ctx: MeasureContext): string {
  switch (spec.kind) {
    case 'profile':
      return profilePath(spec, frameOf(spec.frame, frames)).path
    case 'taper':
      return taperPath(spec, frames, ctx).path
    case 'ribbon':
      return ribbonPath(spec, frames, ctx).path
    case 'ellipse': {
      const c = at(frameOf(spec.frame, frames), spec.u, spec.v)
      return ellipsePath(c.x, c.y, resolveMeasure(spec.rx, ctx), resolveMeasure(spec.ry, ctx))
    }
    case 'rrect': {
      const c = at(frameOf(spec.frame, frames), spec.u, spec.v)
      const w = resolveMeasure(spec.w, ctx)
      const h = resolveMeasure(spec.h, ctx)
      return rrectPath(c.x - w / 2, c.y - h / 2, w, h, resolveMeasure(spec.r, ctx))
    }
    case 'polygon':
      return polygonPath(spec.pts.map((p) => resolvePt(p, frames)))
    default:
      throw new Error('E_SKETCH_SHAPE: unknown shape kind "' + String((spec as { kind?: string }).kind) + '"')
  }
}

function isShapeSpec(x: unknown): x is ShapeSpec {
  return Boolean(x) && typeof x === 'object'
}

export interface ResolvedPart {
  id: string
  sourceId: string
  ink: string
  role: ToneRole
  order: number
  path: string
  polygon: Polygon
  bbox: { x: number; y: number; w: number; h: number }
  cells: { w: number; h: number; min: number }
  norm: number
  tone: number
  spread: number
  sizeHint: string
  closed: boolean
  stroke?: { width: number; cells: number; hint: string; tone?: ToneRole }
  knockout?: { widthCells: number }
  material?: 'line' | 'area'
}

interface Instance {
  id: string
  sourceId: string
  ink: string
  path: string
  sizeHint: string
  order: number
  seq: number
  clipTo?: string
  clipShape?: { path: string }
  subtract?: string[]
  subtractShapes?: Array<{ path: string }>
  stroke?: { width: number; cells: number; hint: string; tone?: ToneRole }
  grain?: 'strand'
  knockout?: { widthCells: number }
  structures?: SketchPart['structures']
}

function expandPart(part: SketchPart, rank: number, frames: Map<string, Frame>, ctx: MeasureContext): Instance[] {
  const raw = resolveGeometry(part.shape, frames, ctx)
  const opsRaw = (part.subtract ?? []).filter(isShapeSpec).map((s) => resolveGeometry(s, frames, ctx))
  const clipRaw = part.clipTo !== undefined && isShapeSpec(part.clipTo) ? resolveGeometry(part.clipTo, frames, ctx) : undefined

  // 旋转 / 镜像必须对「内联操作数」一起做：否则镜像出的环会去减另一边那个孔
  const rotateOnly = (d: string): string => {
    if (!part.rotate) return d
    const c = resolvePt(part.rotate.about, frames)
    const rad = (part.rotate.deg * Math.PI) / 180
    const cos = Math.cos(rad)
    const sin = Math.sin(rad)
    return remapPath(d, (q) => {
      const x = q.x - c.x
      const y = q.y - c.y
      return { x: c.x + x * cos - y * sin, y: c.y + x * sin + y * cos }
    })
  }
  // 基本件：先旋转；副本：镜像(旋转(原件))，这样「左马尾往左甩」镜像出来就是「右马尾往右甩」
  const basePath = rotateOnly(raw)
  const baseOps = opsRaw.map(rotateOnly)
  const baseClip = clipRaw !== undefined ? rotateOnly(clipRaw) : undefined

  const sizeHint = sizeHintOf(part.shape, ctx)
  const stroke = part.stroke
    ? (() => {
        const width = resolveMeasure(part.stroke.width, ctx)
        return { width, cells: lenToCells(width, ctx.cell), hint: measureLabel(part.stroke.width), tone: part.stroke.tone }
      })()
    : undefined

  const common = {
    sourceId: part.id,
    ink: part.ink ?? '',
    sizeHint,
    subtract: (part.subtract ?? []).filter((x): x is string => typeof x === 'string'),
    stroke,
    grain: part.grain,
    material: part.material,
    structures: part.structures,
    // 线角色：宽度由引擎按「这件最薄的方向」定，至少 1 格；具体挖多宽在出图时算
    knockout:
      part.material === 'line'
        ? {
            widthCells: Math.max(
              1,
              Math.round(
                Math.min(
                  Math.abs(measure(pathToPolygon(basePath)).bbox.w),
                  Math.abs(measure(pathToPolygon(basePath)).bbox.h)
                ) / ctx.cell
              )
            )
          }
        : undefined
  }
  const out: Instance[] = [
    {
      id: part.id,
      path: basePath,
      order: rank,
      seq: 0,
      ...common,
      clipTo: typeof part.clipTo === 'string' ? part.clipTo : undefined,
      clipShape: baseClip !== undefined ? { path: baseClip } : undefined,
      subtractShapes: baseOps.map((p) => ({ path: p }))
    }
  ]

  if (part.mirror) {
    const axisX =
      part.mirror === true
        ? at(frameOf((part.shape as { frame?: string }).frame ?? 'canvas', frames), 0.5, 0.5).x
        : resolvePt(part.mirror.about, frames).x
    out.push({
      id: part.id + '.m',
      path: mirrorPathX(basePath, axisX),
      order: rank,
      seq: 1,
      ...common,
      clipTo: typeof part.clipTo === 'string' ? part.clipTo : undefined,
      clipShape: baseClip !== undefined ? { path: mirrorPathX(baseClip, axisX) } : undefined,
      subtractShapes: baseOps.map((p) => ({ path: mirrorPathX(p, axisX) }))
    })
  }

  if (part.repeat) {
    const { count, from, to } = part.repeat
    if (!Number.isInteger(count) || count < 2) throw new Error('E_SKETCH_REPEAT: "' + part.id + '" repeat.count must be an integer >= 2')
    const p0 = resolvePt(from, frames)
    const p1 = resolvePt(to, frames)
    const rad = ((part.repeat.rotate ?? 0) * Math.PI) / 180
    for (let i = 1; i < count; i++) {
      const t = i / (count - 1)
      const dx = (p1.x - p0.x) * t
      const dy = (p1.y - p0.y) * t
      const place = (d: string): string => {
        let res = translatePath(d, dx, dy)
        if (rad !== 0) {
          const cx = p0.x + dx
          const cy = p0.y + dy
          const ang = rad * i
          const c = Math.cos(ang)
          const s = Math.sin(ang)
          res = remapPath(res, (q) => {
            const x = q.x - cx
            const y = q.y - cy
            return { x: cx + x * c - y * s, y: cy + x * s + y * c }
          })
        }
        return res
      }
      out.push({
        id: part.id + '.r' + i,
        path: place(basePath),
        order: rank,
        seq: 1 + i,
        ...common,
        clipTo: typeof part.clipTo === 'string' ? part.clipTo : undefined,
        clipShape: baseClip !== undefined ? { path: place(baseClip) } : undefined,
        subtractShapes: baseOps.map((p) => ({ path: place(p) }))
      })
    }
  }
  return out
}

// ---------------------------------------------------------------- 解算

export interface ResolvedSketch {
  doc: SketchDoc & { pitch: number; paper: string; inks: SketchInkDef[] }
  parts: ResolvedPart[]
  adjacency: AdjacencyPair[]
  shape: ShapeDoc
  palette: PaletteDoc
  diagnostics: Diagnostic[]
  adjustments: ToneAdjustment[]
  timings: { resolveMs: number; diagnosticsMs: number }
}

function dotScaleOf(ink: SketchInkDef): DotScale {
  const mapping = { mapping: ink.mapping ?? 'ink', radius: ink.radius ?? { min: 0, max: 0.42 } }
  return {
    toneToNorm: (t) => toneToRadiusNorm(t, mapping),
    normToTone: (n) => toneFromRadiusNorm(n, mapping),
    maxNorm: mapping.radius.max
  }
}

export function resolveSketch(input: SketchDoc): ResolvedSketch {
  const t0 = Date.now()
  assertSketchDoc(input)
  const doc = normalizeSketch(input)
  const pitch = doc.pitch
  const minCells = doc.minCells ?? 2
  const defs = expandGroups(doc)
  const ranks = resolveOrders(defs)
  const frames = new Map<string, Frame>()
  frames.set('canvas', canvasFrame(doc.canvas.width, doc.canvas.height))
  const ctx: MeasureContext = { frames, units: doc.units ?? {}, cell: pitch, snap: doc.snap?.sizes !== 'none' }
  const inksById = new Map(doc.inks.map((i) => [i.id, i] as [string, SketchInkDef]))
  const defaultInk = (doc.inks[0] as SketchInkDef).id

  const instances: Array<Instance & { role: ToneRole; relief: number }> = []
  const contours: Array<{ id: string; closed: boolean; detail: string }> = []
  for (const def of defs) {
    const expanded = expandPart(def, ranks.get(def.id) ?? 0, frames, ctx)
    const ink = def.ink ?? defaultInk
    if (!inksById.has(ink)) throw new Error('E_SKETCH_INK: part "' + def.id + '" uses ink "' + ink + '" which is not declared')
    for (const inst of expanded) {
      const check = checkClosed(inst.path)
      contours.push({ id: inst.id, closed: check.closed, detail: check.detail })
      instances.push({ ...inst, ink, role: def.tone, relief: def.relief ?? 1 })
    }
    const first = expanded[0] as Instance
    frames.set(def.id, frameOfAnchors(deriveAnchors(def.id, pathToPolygon(first.path))))
  }

  // 布尔引用随副本走
  const suffixOf = (id: string): string => {
    const dot = id.lastIndexOf('.')
    return dot > 0 ? id.slice(dot + 1) : ''
  }
  const idsNow = new Set(instances.map((i) => i.id))
  for (const inst of instances) {
    const suffix = suffixOf(inst.id)
    if (!suffix || (suffix !== 'm' && !suffix.startsWith('r'))) continue
    const remap = (ref: string): string => (idsNow.has(ref + '.' + suffix) ? ref + '.' + suffix : ref)
    if (inst.clipTo) inst.clipTo = remap(inst.clipTo)
    if (inst.subtract) inst.subtract = inst.subtract.map(remap)
  }

  // 层序统一编号：副本排在原件之后
  instances.sort((a, b) => a.order - b.order || a.seq - b.seq)
  instances.forEach((inst, k) => {
    inst.order = k
  })

  const canvas = gridCanvas(doc.canvas.width, doc.canvas.height, pitch)
  const polys = instances.map((i) => ({ id: i.id, polygon: pathToPolygon(i.path) }))
  const polyById = new Map(polys.map((p) => [p.id, p.polygon] as [string, Polygon]))
  const bboxById = new Map(instances.map((i, k) => [i.id, measure((polys[k] as { polygon: Polygon }).polygon).bbox] as [string, { x: number; y: number; w: number; h: number }]))
  const allPairs = gridAdjacency(polys, canvas)
  // 不同墨本来就能靠颜色分开 → 点径可辨性只在**同墨**内部要求
  const sameInk = (a: string, b: string): boolean => (instances.find((i) => i.id === a) as Instance).ink === (instances.find((i) => i.id === b) as Instance).ink
  const adjacency = allPairs.filter((p) => sameInk(p.a, p.b))

  const assignments = new Map<string, RoleAssignment>()
  const adjustments: ToneAdjustment[] = []
  const minDeltaPx = doc.minDotDeltaPx ?? pitch * 0.05
  for (const ink of doc.inks) {
    const members = instances.filter((i) => i.ink === ink.id)
    if (members.length === 0) continue
    const ids = new Set(members.map((m) => m.id))
    const result = assignRoles(
      members.map((m) => ({ id: m.id, role: m.role, bbox: bboxById.get(m.id) as { x: number; y: number; w: number; h: number }, relief: m.relief })),
      adjacency.filter((p) => ids.has(p.a)),
      { light: { x: doc.light[0], y: doc.light[1] }, cell: pitch, minDeltaNorm: minDeltaPx / pitch, scale: dotScaleOf(ink), pitch }
    )
    for (const [k, v] of result.assignments) assignments.set(k, v)
    adjustments.push(...result.adjustments)
  }

  const parts: ResolvedPart[] = instances.map((inst, k) => {
    const polygon = (polys[k] as { polygon: Polygon }).polygon
    const m = measure(polygon)
    const a = assignments.get(inst.id) as RoleAssignment
    return {
      id: inst.id,
      sourceId: inst.sourceId,
      ink: inst.ink,
      role: inst.role,
      order: inst.order,
      path: inst.path,
      polygon,
      bbox: m.bbox,
      cells: cellsOf(m.bbox, pitch),
      norm: a.norm,
      tone: a.tone,
      spread: a.spread,
      sizeHint: inst.sizeHint,
      closed: contours.find((c) => c.id === inst.id)?.closed ?? false,
      stroke: inst.stroke,
      knockout: inst.knockout,
      material: inst.material
    }
  })

  const shape: ShapeDoc = {
    kind: 'shape',
    schemaVersion: 1,
    id: 'shape.' + doc.id,
    units: 'design',
    parts: parts.map((p, k) => {
      const a = assignments.get(p.id) as RoleAssignment
      const inst = instances[k] as Instance & { role: ToneRole }
      const out: ShapePartDoc = {
        id: p.id,
        order: p.order,
        bind: { joint: 'root' },
        geometry: { path: p.path },
        fill: { ramp: 'tone', level: a.tone }
      }
      // ---- 件内结构：作者的水平写法 → design 坐标 ----
      // resolvePt 返回的是 {x,y}，结构项要的是二元组。这里必须显式取 x/y：
      // 直接把对象强转成 [number, number] 会得到 [undefined, undefined]，高度场整层变 NaN，
      // 而 NaN 参与比较恒为 false，验收脚本会静默显示「0 格变化」而不是报错（踩过一次）。
      const structures = (inst.structures ?? []).map((s) => {
        const pa = resolvePt(s.at, frames)
        const pb = s.to ? resolvePt(s.to, frames) : undefined
        const rr = resolveMeasure(s.r, ctx)
        if (!Number.isFinite(pa.x) || !Number.isFinite(pa.y) || !(rr > 0) || !Number.isFinite(s.h)) {
          throw new Error('E_SKETCH_STRUCTURE: part "' + p.id + '" structure "' + s.kind + '" needs finite at, r > 0, finite h')
        }
        // 名词决定符号与线型：作者写「凹/沟」就得到凹/沟，不必记住要写负的 h。
        // 五种名词因此不是别名——kind 有消费方，凹/沟为负、褶用折线（sharp=1）。
        const sign = STRUCTURE_SIGN[s.kind]
        if (sign === undefined) throw new Error('E_SKETCH_STRUCTURE: unknown kind "' + String(s.kind) + '"')
        if ((s.kind === 'ridge' || s.kind === 'groove') && !pb) {
          throw new Error('E_SKETCH_STRUCTURE: part "' + p.id + '" ' + s.kind + ' needs a "to" point (a ridge without a path is a bump)')
        }
        return {
          kind: s.kind,
          at: [pa.x, pa.y] as [number, number],
          to: pb ? ([pb.x, pb.y] as [number, number]) : undefined,
          r: rr,
          h: sign === 0 ? s.h : Math.abs(s.h) * sign,
          sharp: s.kind === 'fold' ? 1 : s.sharp
        }
      })
      if (structures.length > 0) out.structures = structures
      // ---- 明暗场：窗口来自角色（中心）+ 引擎常量（半宽），场由形体/主光/走向推出 ----
      const inkDef = inksById.get(p.ink) ?? (doc.inks[0] as SketchInkDef)
      if (!FLAT_ROLES.has(p.role)) {
        const sc = dotScaleOf(inkDef)
        const mul = (instances[k] as Instance & { relief?: number }).relief ?? 1
        // 下沿只放 0.6 倍（暗部要留纸，不能一路压到黑），上沿放宽（受光面要走满墨）
        const loN = Math.max(0, a.norm - RELIEF_WINDOW * mul * 0.6)
        const hiN = Math.min(sc.maxNorm, a.norm + RELIEF_WINDOW * mul)
        const [lx0, ly0] = doc.light
        const ll = Math.hypot(lx0, ly0) || 1
        const edgeBase = Math.min(p.bbox.w, p.bbox.h) / pitch
        out.relief = {
          lo: sc.normToTone(loN),
          hi: sc.normToTone(hiN),
          edgeWeight: 0.85,
          lightWeight: 0.85,
          light: [lx0 / ll, ly0 / ll],
          // 形体项的半径：越小，受光面越大（亮部面积靠它，不是靠调窗口）
          // 边带宽度：参考图的脸是「大面积受光 + 窄暗边」，所以只取 0.15×最短边
          edgeCells: Math.max(1.5, Math.min(6, edgeBase * 0.15)),
          strand: inst.grain === 'strand' ? { weight: 0.34, freqCells: 2.4, along: p.bbox.h >= p.bbox.w ? 'x' : 'y' } : undefined
        }
      }
      if (inst.clipTo) out.clip = inst.clipTo
      if (inst.clipShape) out.clipShape = inst.clipShape
      if (inst.subtract && inst.subtract.length > 0) out.subtract = inst.subtract
      if (inst.subtractShapes && inst.subtractShapes.length > 0) out.subtractShapes = inst.subtractShapes
      if (inst.stroke) {
        const strokeTone = inst.stroke.tone ?? 'ink'
        out.stroke = { width: inst.stroke.width, role: 'tone', level: dotScaleOf(inksById.get(p.ink) ?? (doc.inks[0] as SketchInkDef)).normToTone(ROLE_CENTERS_NORM[strokeTone]) }
      }
      return out
    })
  }

  const palette: PaletteDoc = { kind: 'palette', schemaVersion: 1, id: 'palette.' + doc.id, ramps: { tone: ['#000000', '#ffffff'] } }

  const t1 = Date.now()
  const operands = instances.flatMap((i) => [i.clipTo, ...(i.subtract ?? [])]).filter((x): x is string => typeof x === 'string')
  const diagnostics = diagnose({
    parts: parts.map((p) => ({ id: p.id, role: p.role, norm: p.norm, polygon: p.polygon, order: p.order, sizeHint: p.sizeHint })),
    strokes: parts
      .filter((p) => p.stroke)
      .map((p) => ({ id: p.id + '.stroke', width: (p.stroke as { width: number }).width, cells: (p.stroke as { cells: number }).cells, hint: (p.stroke as { hint: string }).hint })),
    adjacency,
    canvas,
    operands,
    grid: { pitch, minCells },
    minDotDeltaPx: minDeltaPx,
    normToPx: (n) => n * pitch,
    contours
  })
  const t2 = Date.now()
  return { doc, parts, adjacency, shape, palette, diagnostics, adjustments, timings: { resolveMs: t1 - t0, diagnosticsMs: t2 - t1 } }
}

// ---------------------------------------------------------------- 出图（多墨套印）

export interface SketchRender {
  path: string
  sha256: string
  bytes: number
  image: { width: number; height: number }
  pixels: Uint8ClampedArray
  dots: number
  radiusPx: [number, number]
  plates: string[]
  timings: { resolveMs: number; diagnosticsMs: number; toneMs: number; screenMs: number; encodeMs: number; totalMs: number }
  /** 量程验收指标（从渲出来的画面按网点格算） */
  stats: { p5: number; p50: number; p95: number; medianDotPx: number; dots: number; cells: number }
  /** 实验探针（只有 collect:true 时给） */
  collect?: CollectData
  diagnostics: Diagnostic[]
  adjustments: ToneAdjustment[]
}

/**
 * 量程自动定标：点亮径的中位数由「该墨最大点径 × √want」决定，
 * 所以反解 maxNorm = 目标中位点径 / (pitch · √median(want))。
 * 作者不再写 radius；进不了目标区间由诊断报出来。
 */
export interface PlateCalibration {
  /** 该墨的最大点径（pitch 的比例） */
  maxNorm: number
  /** 整体曝光（历史字段；现为 gamma 曲线指数） */
  exposure: number
  /** 音调曲线指数 t^gamma（逐件渲染时必须复用同一个，否则和定标对不上） */
  gamma: number
  /** 定标后用于出屏的音调表（已含曝光） */
  tone: Float32Array
  /** 定标后的实测指标 */
  p5: number
  p50: number
  p95: number
  medianDotPx: number
}

/**
 * 量程自动定标（二维搜索：最大点径 × 整体曝光）。
 *
 * 两条约束各有归属：
 *   · p95 亮度 由**最大点径**决定（受光面能不能走到满墨）；
 *   · 点径中位 由**整体曝光**决定（整幅偏亮还是偏暗）。
 * 因此不能只按中位数反解 max —— 那样会把最亮点一起压下去（实测最大点径从 4.2 掉到 2.6px，
 * 画面变灰）。这里在两张一维网格上搜，取联合误差最小的一对。
 *
 * 曝光等价于「所有窗口一起平移」，所以只需把音调表整体后移一次，不必重渲几何。
 */
function calibratePlate(
  tone0: Float32Array,
  paperLum: number,
  inkLum: number,
  polarity: 'screen' | 'inverse',
  pitch: number,
  targets: { medianDotPx: number; p5: number; p95: number }
): PlateCalibration {
  const lumAt = (t: number, maxNorm: number): number => {
    const want = Math.max(0, Math.min(1, polarity === 'inverse' ? 1 - t : t))
    const r = pitch * maxNorm * Math.sqrt(want)
    const cov = Math.min(1, (Math.PI * r * r) / (pitch * pitch))
    return paperLum * (1 - cov) + inkLum * cov
  }
  // 曝光只作用于**有墨的格子**：没有覆盖的格子是纸，加上曝光会重新落墨（实测满屏小点）
  const baseValue = polarity === 'inverse' ? 1 : 0
  /**
   * 音调曲线：t' = t^γ。γ 是**形状**参数而不是平移——
   *   压中低段（点变小、中位下移），但 t=1 的顶部保持不变（p95 不被拖下来）。
   * 之前用「整体曝光」压中位，顶部一起被压掉，结果 p95 从 0.63 掉到 0.43（第五轮回退的机理）。
   */
  const curved = (i: number, gamma: number): number => {
    const t0 = tone0.data[i] as number
    if (!Number.isFinite(t0)) return baseValue
    if (Math.abs(t0 - baseValue) < 1e-6) return baseValue
    const t = Math.max(0, Math.min(1, t0))
    return gamma === 1 ? t : Math.pow(t, gamma)
  }
  const evaluate = (gamma: number, maxNorm: number): { p5: number; p50: number; p95: number; medianDotPx: number } => {
    const lums: number[] = []
    const radii: number[] = []
    for (let i = 0; i < tone0.data.length; i++) {
      const t = curved(i, gamma)
      lums.push(lumAt(t, maxNorm))
      const want = Math.max(0, Math.min(1, polarity === 'inverse' ? 1 - t : t))
      const r = pitch * maxNorm * Math.sqrt(want)
      if (r > 0.25) radii.push(r)
    }
    lums.sort((a, b) => a - b)
    radii.sort((a, b) => a - b)
    const q = (arr: number[], p: number): number => (arr.length ? (arr[Math.min(arr.length - 1, Math.floor(arr.length * p))] as number) : 0)
    return { p5: q(lums, 0.05), p50: q(lums, 0.5), p95: q(lums, 0.95), medianDotPx: q(radii, 0.5) }
  }
  /**
   * 两阶段定标（先把亮度钉住，再把点径钉住）：
   *   阶段一：曝光 0 时，二分最大点径 → 画面 p95 命中目标；
   *   阶段二：固定最大点径，二分曝光 → 点径中位命中目标；
   *   两轮交替（曝光会改变分布，所以回代一次）。
   * 早期版本用「p95×3 + 中位/10」的单目标搜索，权重差 30 倍，
   * 结果亮度达标、点径翻倍——这正是要拆成两阶段的原因。
   */
  const bisect = (fn: (x: number) => number, target: number, lo: number, hi: number): number => {
    let a = lo
    let b = hi
    for (let k = 0; k < 14; k++) {
      const m = (a + b) / 2
      if (fn(m) < target) a = m
      else b = m
    }
    return (a + b) / 2
  }
  /**
   * (γ, 最大点径) 的**二维网格搜索**，两项误差各自归一化后再相加：
   *   γ 负责分布形状（压中低段），最大点径负责顶部；两者会互相抵消，
   *   交替二分是发散的（实测 γ↑→p95↓→最大点径↑→中位↑）。
   * 同时加一条**覆盖率约束**：亮到目标 p95 的格子必须占够一定比例，
   * 否则「p95 达标」只是少数几个点撑起来的假达标。
   */
  const COVER_TARGET = 0.03
  let best = { gamma: 1, maxNorm: 0.42, err: Infinity, q: { p5: 0, p50: 0, p95: 0, medianDotPx: 0 }, cover: 0 }
  for (let gi = 0; gi <= 8; gi++) {
    const gamma = 0.4 + gi * 0.25
    for (let mi = 0; mi <= 8; mi++) {
      const maxNorm = 0.15 + mi * 0.05
      const q = evaluate(gamma, maxNorm)
      // 亮部占比：明度 >= 目标 p95 的格子比例
      let high = 0
      for (let i = 0; i < tone0.data.length; i++) {
        if (lumAt(curved(i, gamma), maxNorm) >= targets.p95 - 0.03 && Math.abs((tone0.data[i] as number) - baseValue) > 1e-6) high++
      }
      const cover = high / Math.max(1, tone0.data.length)
      const err =
        Math.pow((q.p95 - targets.p95) / 0.08, 2) +
        Math.pow((q.medianDotPx - targets.medianDotPx) / 0.5, 2) +
        Math.pow(Math.max(0, COVER_TARGET - cover) / COVER_TARGET, 2) * 2
      if (err < best.err) best = { gamma, maxNorm, err, q, cover }
    }
  }
  const gamma = best.gamma
  const maxNorm = best.maxNorm
  void bisect
  const safeMax = Number.isFinite(best.maxNorm) && best.maxNorm > 0 ? best.maxNorm : 0.42
  const safeDelta = Number.isFinite(best.gamma) ? best.gamma : 1
  const tone = new Float32Array(tone0.data.length)
  for (let i = 0; i < tone0.data.length; i++) tone[i] = curved(i, safeDelta)
  const q = best.q
  return {
    maxNorm: safeMax,
    exposure: safeDelta,
    gamma: safeDelta,
    tone,
    p5: Number.isFinite(q.p5) ? q.p5 : 0,
    p50: Number.isFinite(q.p50) ? q.p50 : 0,
    p95: Number.isFinite(q.p95) ? q.p95 : 0,
    medianDotPx: Number.isFinite(q.medianDotPx) ? q.medianDotPx : 0
  }
}

/** 从**渲出来的画面**按网点格统计明度分位（与离线 measure 脚本同一口径）。 */
function toneStatsOf(
  img: RasterImage,
  pitch: number,
  mask?: Uint8Array
): { p5: number; p50: number; p95: number; cells: number } {
  const cols = Math.floor(img.width / pitch)
  const rows = Math.floor(img.height / pitch)
  const vals: number[] = []
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      // 口径：只统计**有墨覆盖**的格子（留白会把 p5 稀释掉）
      if (mask && mask[r * cols + c] !== 1) continue
      let s = 0
      for (let j = 0; j < pitch; j++) {
        const row = r * pitch + j
        for (let i = 0; i < pitch; i++) {
          const o = (row * img.width + c * pitch + i) * 4
          s += ((img.data[o] as number) * 0.299 + (img.data[o + 1] as number) * 0.587 + (img.data[o + 2] as number) * 0.114) / 255
        }
      }
      vals.push(s / (pitch * pitch))
    }
  }
  vals.sort((a, b) => a - b)
  const at = (q: number): number => vals[Math.min(vals.length - 1, Math.max(0, Math.floor(vals.length * q)))] as number
  return { p5: at(0.05), p50: at(0.5), p95: at(0.95), cells: vals.length }
}

function resolveHex(hexOrRole: string): [number, number, number] {
  if (!/^#[0-9a-fA-F]{6}$/.test(hexOrRole)) {
    throw new Error('E_SKETCH_COLOR: colors must be #rrggbb in a sketch doc, got "' + hexOrRole + '"')
  }
  const c = parseHex(hexOrRole)
  return [c.r, c.g, c.b]
}

export interface CollectData {
  /** 每张墨半调之前的连续明暗场 */
  platesTone: Array<{ ink: string; width: number; height: number; data: Float32Array }>
  /** 每格实际用到的点径（px，取各墨最大值）与覆盖率 */
  cellRadius: Float32Array
  cellCoverage: Float32Array
  /** 每格最上面那件（谁盖住了别的） */
  topPart: string[]
  /** 每件的声明格数 / 可见格数 / 主要遮挡者 */
  visibility: Array<{ id: string; declared: number; visible: number; ratio: number; occluders: Array<{ id: string; cells: number }> }>
  /**
   * 每件自己的连续明暗场（按**声明范围**求值，与遮挡无关）。
   * 「脸平不平」要看这个，而不是看画面上被头发盖住之后的样子。
   */
  reliefOf: Record<string, Float32Array>
  /** 擦除掩码（线角色在亮版上挖出的缝），用于量「线」的实测宽度与连续性 */
  knockMask: Float32Array
  /** 每格最后落墨的那张墨（合成顺序的实测结果） */
  cellInk: string[]
  /** 每件的高度场（查工序对账用） */
  heightOf: Record<string, Float32Array>
  /**
   * 每件**自己**落在每格上的点径（像素），与遮挡无关。
   * 「这张脸自己有没有层次」用它量；cellRadius 是格上最后落墨的那件，被压住的部位量不到。
   */
  radiusOf: Record<string, Float32Array>
}

export function renderSketch(
  input: SketchDoc,
  opts: { outDir: string; name?: string; mapping?: 'legacy' | 'compress'; collect?: boolean }
): SketchRender {
  const t0 = Date.now()
  const resolved = resolveSketch(input)
  const doc = resolved.doc
  const pitch = doc.pitch
  const width = doc.canvas.width
  const height = doc.canvas.height

  const tA = Date.now()
  const solved = shapeSolve(resolved.shape, { frame: 0, cell: pitch })
  const layers = solved.layers.map((l) => ({ ...l, maxLevel: 1 }))
  const inkOfLayer = (from: string): string => {
    const partId = from.split(':')[1] ?? ''
    return resolved.parts.find((p) => p.id === partId)?.ink ?? (doc.inks[0] as SketchInkDef).id
  }
  const targets = { ...DEFAULT_TARGETS, ...(doc.targets ?? {}) }
  /** 纸墨关系：noir = 暗底亮点（点越大越亮）；light = 浅纸暗点 */
  const intent = doc.intent ?? 'noir'
  const polarity: 'screen' | 'inverse' = intent === 'noir' ? 'screen' : 'inverse'
  const paperRgb = parseHex(doc.paper)
  let image: RasterImage = createImage(width, height, [paperRgb.r, paperRgb.g, paperRgb.b, 255])
  let dots = 0
  let rMin = Infinity
  let rMax = -Infinity
  const plates: string[] = []
  const dotRadiiPx: number[] = []
  // ---- 有墨区（统计口径）+ 擦除掩码（线角色的跨版挖空）----
  const cellGrid = gridCanvas(width, height, pitch)
  const cellCount = cellGrid.cols * cellGrid.rows
  const platesTone: Array<{ ink: string; width: number; height: number; data: Float32Array }> = []
  const rawByLayer = new Map<string, Float32Array>()
  const heightByLayer = new Map<string, Float32Array>()
  const maxRadius = new Float32Array(cellCount)
  const maxCoverage = new Float32Array(cellCount)
  const inkMask = new Uint8Array(cellCount)
  const knockMask = new Float32Array(cellCount)
  let hasKnock = false
  const partMasks = new Map<string, ReturnType<typeof cellMask>>()
  for (const p of resolved.parts) {
    const m = cellMask(p.polygon, cellGrid)
    partMasks.set(p.id, m)
    for (let i = 0; i < cellCount; i++) if (m.on[i] === 1) inkMask[i] = 1
  }
  /** 按给定宽度倍率重建擦除掩码；只挖 material:'line' 自己那条缝。 */
  const buildKnock = (widthScale: number): void => {
    knockMask.fill(0)
    hasKnock = false
    for (const p of resolved.parts) {
      if (!p.knockout) continue
      const w = p.knockout.widthCells * pitch * widthScale
      // 缝宽 = 线宽本身 + 至多一格余量（保证最小点径下也空得出一格）
      const grow = Math.max(0, (pitch - w) / 2)
      const grown = grow > 0 ? offsetPolygon(p.polygon, grow, 2) : p.polygon
      const cov = coverageOf(grown, cellGrid, 2)
      for (let i = 0; i < cellCount; i++) if ((cov[i] as number) > knockMask[i]!) knockMask[i] = cov[i] as number
      hasKnock = true
    }
  }
  /**
   * 硬约束：挖完之后任何部件的有效覆盖率不得低于 KNOCK_FLOOR（关掉擦除时的覆盖率 × floor）。
   * 违反就把缝宽收窄再试；收到底仍违反则由诊断报出（带「收到几格」的改法）。
   */
  const KNOCK_FLOOR = 0.8
  const coverageViolations: Array<{ id: string; ratio: number; widthCells: number }> = []
  const checkCoverage = (): Array<{ id: string; ratio: number; widthCells: number }> => {
    const bad: Array<{ id: string; ratio: number; widthCells: number }> = []
    for (const p of resolved.parts) {
      const m = partMasks.get(p.id) as ReturnType<typeof cellMask>
      if (m.area === 0) continue
      let after = 0
      for (let i = 0; i < cellCount; i++) if (m.on[i] === 1 && knockMask[i]! < 0.5) after++
      const ratio = after / m.area
      if (ratio < KNOCK_FLOOR) bad.push({ id: p.id, ratio, widthCells: p.knockout?.widthCells ?? 0 })
    }
    return bad
  }
  buildKnock(1)
  let violations = checkCoverage()
  if (violations.length > 0) {
    buildKnock(0.6)
    violations = checkCoverage()
  }
  coverageViolations.push(...violations)
  // 擦除源**只有** material:'line' 的部件自己。
  // 上一轮把「描边环」也算进来，而描边环是 outward 出来的，横跨相邻部件的主体，
  // 于是整幅被挖成筛子（点数 5740→2725，头发主体消失）。这一条不再做。
  const ceilW = Math.ceil(width / pitch) * pitch
  const ceilH = Math.ceil(height / pitch) * pitch

  // ---- 第一遍：按墨定标（整版一起算，量程指标仍是整幅口径）----
  const calByInk = new Map<string, PlateCalibration>()
  for (const ink of doc.inks) {
    const plate = layers.filter((l) => inkOfLayer(l.from) === ink.id)
    if (plate.length === 0) continue
    const tone0 = renderToneMap(plate, ceilW, ceilH, { cell: pitch, anchor: [0, 0], base: polarity === 'inverse' ? 1 : 0 })
    const inkRgbC = parseHex(ink.color)
    const inkLumC = (inkRgbC.r * 0.299 + inkRgbC.g * 0.587 + inkRgbC.b * 0.114) / 255
    const paperLumC = (paperRgb.r * 0.299 + paperRgb.g * 0.587 + paperRgb.b * 0.114) / 255
    const calC = calibratePlate(tone0, paperLumC, inkLumC, polarity, pitch, targets)
    calByInk.set(ink.id, calC)
    plates.push(ink.id)
    if (opts.collect) platesTone.push({ ink: ink.id, width: tone0.width, height: tone0.height, data: calC.tone })
  }

  // ---- 第二遍：按部件声明的层序**逐件上屏** ----
  // 之前是按墨合成：一张墨的**所有**部件都压在先声明的墨之上，于是「后声明的头发墨」
  // 把「先声明的皮肤墨」整片盖掉（实测脸框内皮肤墨在最上面只有 0.0%，只换墨序就 88.8%）。
  // 现在墨只决定颜色/网角，谁压谁完全由部件层序决定。
  const inkById = new Map(doc.inks.map((i) => [i.id, i] as [string, SketchInkDef]))
  const drawOrder = [...resolved.parts].sort((a, b) => a.order - b.order)
  const cellInk = new Array<string>(cellCount).fill('')
  const radiusByPart = new Map<string, Float32Array>()
  for (const part of drawOrder) {
    const partLayers = layers.filter((l) => (l.from.split(':')[1] ?? '') === part.id)
    if (partLayers.length === 0) continue
    const ink = inkById.get(part.ink) as SketchInkDef
    const cal = calByInk.get(part.ink)
    if (!cal) continue
    const raw = renderToneMap(partLayers, ceilW, ceilH, {
      cell: pitch,
      anchor: [0, 0],
      base: polarity === 'inverse' ? 1 : 0,
      captureRaw: opts.collect ? (id, g) => rawByLayer.set(id, g) : undefined,
      captureHeight: opts.collect ? (id, g) => heightByLayer.set(id, g) : undefined
    })
    const baseV = polarity === 'inverse' ? 1 : 0
    const tone = { width: raw.width, height: raw.height, data: new Float32Array(raw.data.length) }
    for (let i = 0; i < raw.data.length; i++) {
      const t0 = raw.data[i] as number
      if (!Number.isFinite(t0) || Math.abs(t0 - baseV) < 1e-6) {
        tone.data[i] = baseV
        continue
      }
      const t = Math.max(0, Math.min(1, t0))
      tone.data[i] = cal.gamma === 1 ? t : Math.pow(t, cal.gamma)
    }
    if (hasKnock && polarity === 'screen') {
      for (let i = 0; i < tone.data.length; i++) if (knockMask[i]! >= 0.5) tone.data[i] = baseV
    }
    const screen = {
      id: ink.id,
      pitch,
      ground: doc.paper,
      ink: ink.color,
      angle: ink.angle ?? 0,
      polarity,
      radius: { min: 0, max: cal.maxNorm },
      mapping: ink.mapping ?? 'ink'
    }
    const out = applyScreensTone(tone, [screen], resolveHex, {
      outWidth: width,
      outHeight: height,
      toneCell: pitch,
      base: image,
      skipGround: true
    })
    image = out.image
    dots += out.observations.dots
    if (out.observations.dots > 0) {
      rMin = Math.min(rMin, out.observations.radiusUsed[0] * pitch)
      rMax = Math.max(rMax, out.observations.radiusUsed[1] * pitch)
    }
    for (let i = 0; i < tone.data.length; i++) {
      const want = polarity === 'inverse' ? 1 - (tone.data[i] as number) : (tone.data[i] as number)
      if (want <= 0.001) continue
      const rad = pitch * cal.maxNorm * Math.sqrt(Math.min(1, want))
      if (rad > 0.25) {
        dotRadiiPx.push(rad)
        if (opts.collect) {
          // 每件自己的点径：脸的指标必须按脸自己的点算，不能按「格上最后落墨的那件」算
          // （脸有 1/3 被头发压着，用合成结果当指标会让件内变化大半量不出来）。
          const own = radiusByPart.get(part.id) ?? new Float32Array(cellCount)
          if (!radiusByPart.has(part.id)) radiusByPart.set(part.id, own)
          if (rad > (own[i] as number)) own[i] = rad
          if (rad > (maxRadius[i] as number)) maxRadius[i] = rad
          const cov = Math.min(1, (Math.PI * rad * rad) / (pitch * pitch))
          if (cov > (maxCoverage[i] as number)) maxCoverage[i] = cov
          cellInk[i] = ink.id
        }
      }
    }
  }
  if (false) for (const ink of doc.inks) {
    const plate = layers.filter((l) => inkOfLayer(l.from) === ink.id)
    if (plate.length === 0) continue
    plates.push(ink.id)
    // 「这张墨不覆盖的地方」= 纸本身：inverse 极性下纸是最亮（1），screen 极性下是最暗（0）。
    // 初始化错了就会让每张墨把整幅画满（实测 30k 点、满屏摩尔纹）。
    const tone0 = renderToneMap(plate, ceilW, ceilH, {
      cell: pitch,
      anchor: [0, 0],
      base: polarity === 'inverse' ? 1 : 0,
      compressInput: opts.mapping === 'compress',
      captureRaw: opts.collect ? (id, g) => rawByLayer.set(id, g) : undefined
    })
    // ---- 量程自动定标（最大点径 × 曝光）----
    const inkRgb0 = parseHex(ink.color)
    const inkLum0 = (inkRgb0.r * 0.299 + inkRgb0.g * 0.587 + inkRgb0.b * 0.114) / 255
    const paperLum0 = (paperRgb.r * 0.299 + paperRgb.g * 0.587 + paperRgb.b * 0.114) / 255
    const cal = calibratePlate(tone0, paperLum0, inkLum0, polarity, pitch, targets)
    const tone = { width: tone0.width, height: tone0.height, data: cal.tone }
    // ---- 跨版擦除：线角色在「点越大越亮」的纸上必须是一道缝 ----
    if (hasKnock && polarity === 'screen') {
      const base = polarity === 'inverse' ? 1 : 0
      for (let i = 0; i < tone.data.length; i++) if (knockMask[i]! >= 0.5) tone.data[i] = base
    }
    const screen = {
      id: ink.id,
      pitch,
      // 这两项仍然要给：applyScreensTone 用它们解析颜色（纸色铺一次、点色就是该墨）
      ground: doc.paper,
      ink: ink.color,
      angle: ink.angle ?? 0,
      polarity,
      radius: { min: 0, max: cal.maxNorm },
      mapping: ink.mapping ?? 'ink'
    }
    const out = applyScreensTone(tone, [screen], resolveHex, {
      outWidth: width,
      outHeight: height,
      toneCell: pitch,
      base: image,
      skipGround: true
    })
    image = out.image
    dots += out.observations.dots
    // 每个实际落下的点的半径（与网点屏同一公式：r = pitch · maxNorm · √want）
    for (let i = 0; i < tone.data.length; i++) {
      const want = polarity === 'inverse' ? 1 - (tone.data[i] as number) : (tone.data[i] as number)
      if (want <= 0.001) continue
      const rad = pitch * cal.maxNorm * Math.sqrt(Math.min(1, want))
      if (rad > 0.25) dotRadiiPx.push(rad)
      if (opts.collect) {
        if (rad > (maxRadius[i] as number)) maxRadius[i] = rad
        const cov = Math.min(1, (Math.PI * rad * rad) / (pitch * pitch))
        if (cov > (maxCoverage[i] as number)) maxCoverage[i] = cov
      }
    }
    if (opts.collect) platesTone.push({ ink: ink.id, width: tone.width, height: tone.height, data: tone.data })
    if (out.observations.dots > 0) {
      rMin = Math.min(rMin, out.observations.radiusUsed[0] * pitch)
      rMax = Math.max(rMax, out.observations.radiusUsed[1] * pitch)
    }
  }
  const tB = Date.now()

  // ---- 量程验收指标（与离线 measure 脚本同口径，直接从渲出来的画面算）----
  const toneStats = toneStatsOf(image, pitch, inkMask)
  dotRadiiPx.sort((a, b) => a - b)
  const medianDotPx = dotRadiiPx.length > 0 ? (dotRadiiPx[Math.floor(dotRadiiPx.length / 2)] as number) : 0
  const stats = {
    p5: toneStats.p5,
    p50: toneStats.p50,
    p95: toneStats.p95,
    medianDotPx,
    dots: dotRadiiPx.length,
    cells: toneStats.cells
  }
  const toneDiag = diagnoseTone({
    ...stats,
    targetP5: targets.p5,
    targetP95: targets.p95,
    targetMedianDotPx: targets.medianDotPx,
    intent
  })

  // ---- 实验探针：明暗场 / 每格点径 / 谁盖谁 ----
  let collect: CollectData | undefined
  if (opts.collect) {
    const topPart = new Array<string>(cellCount).fill('')
    const orderOf = new Map(resolved.parts.map((p) => [p.id, p.order] as [string, number]))
    const byId = new Map(resolved.parts.map((p) => [p.id, p] as [string, ResolvedPart]))
    for (let i = 0; i < cellCount; i++) {
      let best = -1
      let bestId = ''
      for (const p of resolved.parts) {
        const m = partMasks.get(p.id) as ReturnType<typeof cellMask>
        if (m.on[i] !== 1) continue
        const o = orderOf.get(p.id) ?? 0
        if (o > best) {
          best = o
          bestId = p.id
        }
      }
      topPart[i] = bestId
    }
    const visibility = resolved.parts.map((p) => {
      const m = partMasks.get(p.id) as ReturnType<typeof cellMask>
      let visible = 0
      for (let i = 0; i < cellCount; i++) if (topPart[i] === p.id) visible++
      // 谁盖了它：同一格上、order 更大的件
      const occ = new Map<string, number>()
      for (let i = 0; i < cellCount; i++) {
        if (m.on[i] !== 1) continue
        const t = topPart[i] as string
        if (t !== '' && t !== p.id) occ.set(t, (occ.get(t) ?? 0) + 1)
      }
      const occluders = [...occ.entries()].sort((a, b) => b[1] - a[1]).slice(0, 3).map(([id, cells]) => ({ id, cells }))
      return { id: p.id, declared: m.area, visible, ratio: m.area > 0 ? visible / m.area : 0, occluders }
    })
    // 每件自己的明暗场：用渲染时**真正用的**那张逐格场（从 renderToneMap 捕获，未压缩、未夹）
    const reliefOf: Record<string, Float32Array> = {}
    for (const [layerId, grid] of rawByLayer) {
      // 填充层的 layer.id 就是部件 id（描边/内缩层带后缀，它们没有明暗场）
      const partId = layerId.replace(/\.(outline|inset)$/, '')
      if (partId) reliefOf[partId] = grid
    }
    const heightOf: Record<string, Float32Array> = {}
    for (const [layerId, grid] of heightByLayer) heightOf[layerId.replace(/\.(outline|inset)$/, '')] = grid
    collect = { platesTone, cellRadius: maxRadius, cellCoverage: maxCoverage, topPart, visibility, reliefOf, knockMask, cellInk, heightOf, radiusOf: Object.fromEntries(radiusByPart) }
    void byId
  }

  const png = encodePng({ width: image.width, height: image.height, data: image.data })
  const name = opts.name ?? 'sketch'
  mkdirSync(opts.outDir, { recursive: true })
  const path = join(opts.outDir, name + '.png')
  writeFileSync(path, png)
  const tC = Date.now()

  return {
    path,
    sha256: createHash('sha256').update(png).digest('hex'),
    bytes: png.length,
    image: { width: image.width, height: image.height },
    pixels: image.data,
    dots,
    radiusPx: [Number.isFinite(rMin) ? rMin : 0, Number.isFinite(rMax) ? rMax : 0],
    plates,
    timings: {
      resolveMs: resolved.timings.resolveMs,
      diagnosticsMs: resolved.timings.diagnosticsMs,
      toneMs: tB - tA,
      screenMs: tB - tA,
      encodeMs: tC - tB,
      totalMs: tC - t0
    },
    stats,
    collect,
    diagnostics: [...resolved.diagnostics, ...toneDiag],
    adjustments: resolved.adjustments
  }
}
