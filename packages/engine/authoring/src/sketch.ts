/**
 * sketch —— 作者文档（**不含任何坐标**）→ 解算 → 诊断 → 网点出图。
 *
 * 这是四类底层工具的装配点，本身不含新几何、不含新网点数学：
 *   一 相对定位  → layout/anchor.ts（命名锚点）+ layout/frame.ts（坐标系、单位、对齐到格）
 *   二 轮廓形体  → form/profile.ts（剖面）、form/taper.ts（束带）、form/shapes.ts（基础形），
 *                  mirror / repeat / 布尔在本文展开（都是**路径级**变换，不重写几何）
 *   三 音调角色  → tone/roles.ts（角色 → 点径，含相邻点径差）
 *   四 诊断      → diagnose.ts
 * 出图复用既有链：shapeSolve → renderToneMap（音调直通）→ applyScreensTone（网点屏）→ encodePng。
 *
 * 为什么出图不调 sdk 的 renderFrames：那条路径要求画布尺寸是 cell 的整数倍（1191 % 10 ≠ 0），
 * 而网点屏本来就可以在非整数倍画布上按相位铺点。这里只做三件事的编排，不改任何一条判据。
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
import { diagnose, type Diagnostic } from './diagnose.ts'
import { shapeSolve } from './solve.ts'
import { renderToneMap } from './tone.ts'
import { encodePng } from './rasterize/png.ts'
import { parseHex } from './shading/palette.ts'
import { applyScreensTone, expandScreenDoc, toneFromRadiusNorm, toneToRadiusNorm } from '../../raster/src/index.ts'

// ---------------------------------------------------------------- 作者文档

export type ShapeSpec =
  | ProfileSpec
  | TaperSpec
  | { kind: 'ellipse'; frame: string; u: number; v: number; rx: MeasureSpec; ry: MeasureSpec }
  | { kind: 'rrect'; frame: string; u: number; v: number; w: MeasureSpec; h: MeasureSpec; r: MeasureSpec }
  | { kind: 'polygon'; pts: Pt[] }

export interface SketchPart {
  id: string
  /** 音调角色（三）。引擎按光向与形体算出具体档位。 */
  tone: ToneRole
  /** 绘制序，缺省按数组下标 ×10 */
  order?: number
  shape: ShapeSpec
  /**
   * 绕一个点旋转整个部件（度，y 轴向下时正角往顺时针）。
   * 为什么要它：profile 只有竖直轴，而发束、袖、配件几乎都不是竖直的；
   * 没有旋转就只能用 taper 画「对称楔形」，画不出「有走势的发束」。
   * 顺序：先旋转基本件，再 mirror 复制旋转后的结果。
   */
  rotate?: { about: Pt; deg: number }
  /** 对称：true = 沿 shape 所在 frame 的竖直中线镜像；{about} = 沿给定点的竖轴 */
  mirror?: true | { about: Pt }
  /** 沿直线阵列：count 份，从 from 均匀走到 to，每份额外旋转 rotate 度 */
  repeat?: { count: number; from: Pt; to: Pt; rotate?: number }
  /** 布尔交/减（语义，落到网点格的画/不画） */
  clipTo?: string
  subtract?: string[]
  /** 描边：宽度用 MeasureSpec（建议 {cells:n}），颜色走 ink 角色 */
  stroke?: { width: MeasureSpec; tone?: ToneRole }
}

export interface SketchDoc {
  kind: 'sketch'
  schemaVersion: 1
  id: string
  canvas: { width: number; height: number }
  /** 网点屏（复用既有 ScreenDoc；pitch = 网点间距） */
  screen: ScreenDoc
  /** 光向（指向光源） */
  light: [number, number]
  /** 命名单位：{ head: { of: 'head', dim: 'h' } } → 之后可写 { unit: 'head', k: 0.12 } */
  units?: Record<string, { of: string; dim: 'w' | 'h' }>
  /** 最小特征尺度（格），默认 2 */
  minCells?: number
  /** 相邻部位点径差下限（像素），默认 pitch × 0.05 */
  minDotDeltaPx?: number
  /** 长度对齐到格（默认开） */
  snap?: { sizes?: 'cell' | 'none' }
  baseTone?: number
  parts: SketchPart[]
}

// ---------------------------------------------------------------- 解算结果

export interface ResolvedPart {
  id: string
  /** 作者 id（mirror/repeat 展开前的那个） */
  sourceId: string
  role: ToneRole
  roleIndex: number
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
}

export interface ResolvedSketch {
  doc: SketchDoc
  parts: ResolvedPart[]
  adjacency: AdjacencyPair[]
  shape: ShapeDoc
  palette: PaletteDoc
  diagnostics: Diagnostic[]
  adjustments: ToneAdjustment[]
  scale: DotScale
  timings: { resolveMs: number; diagnosticsMs: number }
}

const EPS = 1e-9

function assertSketchDoc(doc: SketchDoc): void {
  const errs: string[] = []
  if (doc?.kind !== 'sketch') errs.push('kind must be "sketch"')
  if (doc?.schemaVersion !== 1) errs.push('schemaVersion must be 1')
  if (!doc?.canvas || !(doc.canvas.width > 0) || !(doc.canvas.height > 0)) errs.push('canvas needs positive width/height')
  if (!doc?.screen || !(doc.screen.pitch > 0)) errs.push('screen.pitch must be > 0')
  if (!Array.isArray(doc?.parts) || doc.parts.length === 0) errs.push('parts must be a non-empty array')
  if (!doc?.light || !(Math.hypot(doc.light[0], doc.light[1]) > EPS)) errs.push('light must be a non-zero vector')
  // 角色分配用的是「音调 → 点径」的解析式；屏上若再叠一层音调重映射，两者会不一致。
  for (const r of doc?.screen?.regions ?? []) {
    if (r.tone) errs.push('screen.regions[].tone 重映射与音调角色的解析式不能同时用：把 black/white/scale/gamma 从 region 里去掉')
  }
  if (doc?.screen?.curve && ((doc.screen.curve.gamma ?? 1) !== 1 || (doc.screen.curve.contrast ?? 1) !== 1)) {
    errs.push('screen.curve 必须是恒等（gamma=1, contrast=1），否则角色给的点径与实际点径不一致')
  }
  const ids = new Set<string>()
  for (const p of doc?.parts ?? []) {
    if (ids.has(p.id)) errs.push('duplicate part id "' + p.id + '"')
    ids.add(p.id)
    if (typeof p.id !== 'string' || p.id.length === 0) errs.push('part id must be a non-empty string')
    if (!(TONE_ROLES as readonly string[]).includes(p.tone)) {
      errs.push('part "' + p.id + '" tone must be one of ' + TONE_ROLES.join('|') + ', got ' + String(p.tone))
    }
    if ('frame' in p.shape && p.shape.frame !== 'canvas' && !ids.has(p.shape.frame)) {
      errs.push(
        'part "' + p.id + '" 的 shape.frame "' + p.shape.frame +
          '" 还不是已声明的部件：坐标系只能引用「更早声明的部件」或 "canvas"'
      )
    }
  }
  if (errs.length > 0) throw new Error('E_SKETCH_DOC: ' + errs.join('; '))
}

function dotScaleOf(doc: SketchDoc): DotScale {
  const region = (doc.screen.regions ?? [])[0]
  if (!region) throw new Error('E_SKETCH_SCREEN: screen needs at least one region')
  const mapping = { mapping: region.mapping ?? 'area', radius: region.radius ?? { min: 0, max: 0.5 } }
  return {
    toneToNorm: (t) => toneToRadiusNorm(t, mapping),
    normToTone: (n) => toneFromRadiusNorm(n, mapping),
    maxNorm: mapping.radius.max
  }
}

interface Instance {
  id: string
  sourceId: string
  path: string
  sizeHint: string
  /** 作者给的相对先后（缺省按数组下标 ×10） */
  order: number
  /** 同一部件展开出的第几份（mirror / repeat） */
  seq: number
  clipTo?: string
  subtract?: string[]
  stroke?: { width: number; cells: number; hint: string; tone?: ToneRole }
}

function sizeHintOf(spec: ShapeSpec, ctx: MeasureContext): string {
  if (spec.kind === 'taper') {
    const a = resolveMeasure(spec.w0, ctx)
    const b = resolveMeasure(spec.w1, ctx)
    return 'min(' + measureLabel(spec.w0) + ', ' + measureLabel(spec.w1) + ')'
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

function expandPart(
  part: SketchPart,
  index: number,
  frames: Map<string, Frame>,
  ctx: MeasureContext,
  doc: SketchDoc
): Instance[] {
  const baseOrder = part.order ?? index * 10
  let basePath = resolveGeometry(part.shape, frames, ctx)
  if (part.rotate) {
    const c = resolvePt(part.rotate.about, frames)
    const rad = (part.rotate.deg * Math.PI) / 180
    const cos = Math.cos(rad)
    const sin = Math.sin(rad)
    basePath = remapPath(basePath, (q) => {
      const x = q.x - c.x
      const y = q.y - c.y
      return { x: c.x + x * cos - y * sin, y: c.y + x * sin + y * cos }
    })
  }
  const sizeHint = sizeHintOf(part.shape, ctx)
  const stroke = part.stroke
    ? (() => {
        const width = resolveMeasure(part.stroke.width, ctx)
        return {
          width,
          cells: lenToCells(width, ctx.cell),
          hint: measureLabel(part.stroke.width),
          tone: part.stroke.tone
        }
      })()
    : undefined
  const common = { sourceId: part.id, sizeHint, clipTo: part.clipTo, subtract: part.subtract, stroke }
  const out: Instance[] = [{ id: part.id, path: basePath, order: baseOrder, seq: 0, ...common }]

  if (part.mirror) {
    const axisX =
      part.mirror === true
        ? at(frameOf((part.shape as { frame?: string }).frame ?? 'canvas', frames), 0.5, 0.5).x
        : resolvePt(part.mirror.about, frames).x
    out.push({ id: part.id + '.m', path: mirrorPathX(basePath, axisX), order: baseOrder, seq: 1, ...common })
  }

  if (part.repeat) {
    const { count, from, to } = part.repeat
    if (!Number.isInteger(count) || count < 2) throw new Error('E_SKETCH_REPEAT: "' + part.id + '" repeat.count must be an integer >= 2')
    const p0 = resolvePt(from, frames)
    const p1 = resolvePt(to, frames)
    const rad = (((part.repeat.rotate ?? 0) * Math.PI) / 180)
    for (let i = 1; i < count; i++) {
      const t = i / (count - 1)
      const dx = (p1.x - p0.x) * t
      const dy = (p1.y - p0.y) * t
      let d = translatePath(basePath, dx, dy)
      if (rad !== 0) {
        const cx = p0.x + dx
        const cy = p0.y + dy
        const ang = rad * i
        const c = Math.cos(ang)
        const s = Math.sin(ang)
        d = remapPath(d, (q) => {
          const x = q.x - cx
          const y = q.y - cy
          return { x: cx + x * c - y * s, y: cy + x * s + y * c }
        })
      }
      out.push({ id: part.id + '.r' + i, path: d, order: baseOrder, seq: 1 + i, ...common })
    }
  }
  void doc
  return out
}

export function resolveSketch(doc: SketchDoc): ResolvedSketch {
  const t0 = Date.now()
  assertSketchDoc(doc)
  const pitch = doc.screen.pitch
  const minCells = doc.minCells ?? 2
  const frames = new Map<string, Frame>()
  frames.set('canvas', canvasFrame(doc.canvas.width, doc.canvas.height))
  const ctx: MeasureContext = {
    frames,
    units: doc.units ?? {},
    cell: pitch,
    snap: doc.snap?.sizes !== 'none'
  }

  const instances: Array<Instance & { role: ToneRole }> = []
  const contours: Array<{ id: string; closed: boolean; detail: string }> = []
  doc.parts.forEach((part, index) => {
    const expanded = expandPart(part, index, frames, ctx, doc)
    for (const inst of expanded) {
      const check = checkClosed(inst.path)
      contours.push({ id: inst.id, closed: check.closed, detail: check.detail })
      instances.push({ ...inst, role: part.tone })
    }
    // 坐标系只登记**基本件**（不登记镜像/阵列出的副本），作者后续引用的是它
    const first = expanded[0] as Instance
    frames.set(part.id, frameOfAnchors(deriveAnchors(part.id, pathToPolygon(first.path))))
  })

  // ---- 布尔引用随副本走 ----
  // 引用写的是源部件 id（如 subtract: ['braid.hole']），但镜像出的 ring.m 必须减掉 hole.m，
  // 否则右边的环会去减左边那个洞 —— 位置上不重叠，于是静默变成「没有孔」。
  const bySuffix = (id: string): string => {
    const dot = id.lastIndexOf('.')
    return dot > 0 ? id.slice(dot + 1) : ''
  }
  const ids = new Set(instances.map((i) => i.id))
  for (const inst of instances) {
    const suffix = bySuffix(inst.id)
    if (!suffix || (suffix !== 'm' && !suffix.startsWith('r'))) continue
    const remap = (ref: string): string => (ids.has(ref + '.' + suffix) ? ref + '.' + suffix : ref)
    if (inst.clipTo) inst.clipTo = remap(inst.clipTo)
    if (inst.subtract) inst.subtract = inst.subtract.map(remap)
  }

  // ---- 层序统一编号：作者只决定相对先后，副本（mirror / repeat）排在原件之后 ----
  // 不这么做的话「显式 order + mirror」会撞号（镜像副本占 base+1，正好撞上下一个部件的 order）。
  instances.sort((a, b) => a.order - b.order || a.seq - b.seq)
  instances.forEach((inst, k) => {
    inst.order = k
  })

  // ---- 三：音调角色 ----
  const canvas = gridCanvas(doc.canvas.width, doc.canvas.height, pitch)
  const polys = instances.map((i) => ({ id: i.id, polygon: pathToPolygon(i.path) }))
  const adjacency = gridAdjacency(polys, canvas)
  const scale = dotScaleOf(doc)
  const minDeltaPx = doc.minDotDeltaPx ?? pitch * 0.05
  const { assignments, adjustments } = assignRoles(
    instances.map((inst, k) => ({
      id: inst.id,
      role: inst.role,
      bbox: measure((polys[k] as { polygon: Polygon }).polygon).bbox
    })),
    adjacency,
    {
      light: { x: doc.light[0], y: doc.light[1] },
      cell: pitch,
      minDeltaNorm: minDeltaPx / pitch,
      scale,
      pitch
    }
  )

  const parts: ResolvedPart[] = instances.map((inst, k) => {
    const polygon = (polys[k] as { polygon: Polygon }).polygon
    const m = measure(polygon)
    const a = assignments.get(inst.id) as RoleAssignment
    return {
      id: inst.id,
      sourceId: inst.sourceId,
      role: inst.role,
      roleIndex: roleIndex(inst.role),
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
      stroke: inst.stroke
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
      if (a.gradient) out.fill.gradient = a.gradient
      if (a.formShade) out.formShade = a.formShade
      if (inst.clipTo) out.clip = inst.clipTo
      if (inst.subtract) out.subtract = inst.subtract
      if (inst.stroke) {
        // 描边的档位也按角色走：ink 在暗底上 = 一条「暗缝」，正好用来把同色的两块分开
        const strokeTone = inst.stroke.tone ?? 'ink'
        out.stroke = {
          width: inst.stroke.width,
          role: 'tone',
          level: scale.normToTone(ROLE_CENTERS_NORM[strokeTone])
        }
      }
      return out
    })
  }

  const palette: PaletteDoc = {
    kind: 'palette',
    schemaVersion: 1,
    id: 'palette.' + doc.id,
    // 音调直通路径只把 ramp 当「满量程」用：两档 = 0..1 连续音调
    ramps: { tone: ['#000000', '#ffffff'] }
  }

  const t1 = Date.now()
  const diagnostics = diagnose({
    parts: parts.map((p) => ({
      id: p.id,
      role: p.role,
      norm: p.norm,
      polygon: p.polygon,
      order: p.order,
      sizeHint: p.sizeHint
    })),
    strokes: parts
      .filter((p) => p.stroke)
      .map((p) => ({ id: p.id + '.stroke', width: (p.stroke as { width: number }).width, cells: (p.stroke as { cells: number }).cells, hint: (p.stroke as { hint: string }).hint })),
    adjacency,
    canvas,
    operands: parts.flatMap((p) => instances.filter((i) => i.id === p.id).flatMap((i) => [i.clipTo, ...(i.subtract ?? [])])).filter((x): x is string => typeof x === 'string'),
    grid: { pitch, minCells },
    minDotDeltaPx: minDeltaPx,
    normToPx: (n) => n * pitch,
    contours
  })
  const t2 = Date.now()

  return { doc, parts, adjacency, shape, palette, diagnostics, adjustments, scale, timings: { resolveMs: t1 - t0, diagnosticsMs: t2 - t1 } }
}

// ---------------------------------------------------------------- 出图

export interface SketchRender {
  path: string
  sha256: string
  bytes: number
  image: { width: number; height: number }
  dots: number
  radiusPx: [number, number]
  timings: { resolveMs: number; diagnosticsMs: number; toneMs: number; screenMs: number; encodeMs: number; totalMs: number }
  diagnostics: Diagnostic[]
  adjustments: ToneAdjustment[]
}

function resolveHex(hexOrRole: string): [number, number, number] {
  if (!/^#[0-9a-fA-F]{6}$/.test(hexOrRole)) {
    throw new Error('E_SKETCH_COLOR: screen colors must be #rrggbb in a sketch doc, got "' + hexOrRole + '"')
  }
  const c = parseHex(hexOrRole)
  return [c.r, c.g, c.b]
}

/** 一帧：解算 → 音调表（网点分辨率）→ 网点屏（输出分辨率）→ PNG。 */
export function renderSketch(doc: SketchDoc, opts: { outDir: string; name?: string }): SketchRender {
  const t0 = Date.now()
  const resolved = resolveSketch(doc)
  const pitch = doc.screen.pitch
  const width = doc.canvas.width
  const height = doc.canvas.height

  const tA = Date.now()
  const solved = shapeSolve(resolved.shape, { frame: 0, cell: pitch })
  // 音调空间满量程 = 1：角色的 tone 就是 0..1 的连续音调，不再被 ramp 档数除
  const layers = solved.layers.map((l) => ({ ...l, maxLevel: 1 }))
  const tone = renderToneMap(layers, Math.ceil(width / pitch) * pitch, Math.ceil(height / pitch) * pitch, {
    cell: pitch,
    anchor: [0, 0],
    base: doc.baseTone ?? 0
  })
  const tB = Date.now()

  const screened = applyScreensTone(tone, expandScreenDoc(doc.screen), resolveHex, {
    outWidth: width,
    outHeight: height,
    toneCell: pitch
  })
  const tC = Date.now()

  const png = encodePng({ width: screened.image.width, height: screened.image.height, data: screened.image.data })
  const name = opts.name ?? 'sketch'
  mkdirSync(opts.outDir, { recursive: true })
  const path = join(opts.outDir, name + '.png')
  writeFileSync(path, png)
  const tD = Date.now()

  return {
    path,
    sha256: createHash('sha256').update(png).digest('hex'),
    bytes: png.length,
    image: { width: screened.image.width, height: screened.image.height },
    dots: screened.observations.dots,
    radiusPx: [
      screened.observations.radiusUsed[0] * pitch,
      screened.observations.radiusUsed[1] * pitch
    ],
    timings: {
      resolveMs: resolved.timings.resolveMs,
      diagnosticsMs: resolved.timings.diagnosticsMs,
      toneMs: tB - tA,
      screenMs: tC - tB,
      encodeMs: tD - tC,
      totalMs: tD - t0
    },
    diagnostics: resolved.diagnostics,
    adjustments: resolved.adjustments
  }
}

// 聚合导出在 ./index.ts：这里不重复导出同名符号（export * 遇到同名会变成歧义）
