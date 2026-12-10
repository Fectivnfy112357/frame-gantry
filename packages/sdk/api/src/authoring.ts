/**
 * SDK 中层与高层：文档构建器 + 组合 + 三个动词 + 一个查询（设计文档 §5.3 / §5.4 / §11.1）。
 *
 * 本版只接了 Node 侧离屏渲染器（见 @framegantry/authoring 的 rasterize），
 * 没有接 HyperFrames 的浏览器渲染路径 —— 这是 demo 明确的落点取舍，不是接口取舍：
 * renderFrames / encodeFrames / renderFilm / describe 的签名按 §11.1 立，实现换芯即可。
 */
import { createHash } from 'node:crypto'
import { mkdirSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { SdkError } from '../../../engine/schema/src/internal/errors.ts'
import type {
  CameraPlan,
  FigureDoc,
  PaletteDoc,
  RasterChainDoc,
  ShapeDoc
} from '../../../engine/schema/src/authoring-docs.ts'
import {
  checkCameraPlan,
  checkFigureDoc,
  checkGridAlign,
  checkLevelsAgainstPalette,
  checkShapeDoc,
  type CheckResult,
  type DocError
} from '../../../engine/authoring/src/check.ts'
import { shapeSolve, cameraSolve, type ResolvedLayer } from '../../../engine/authoring/src/solve.ts'
import { parseHex, expandBand } from '../../../engine/authoring/src/shading/palette.ts'
import { createCellCanvas, coverageOf, fillCells, paintCoverage } from '../../../engine/authoring/src/rasterize/gridfill.ts'
import { terminatorBias } from '../../../engine/authoring/src/shading/terminator.ts'
import { encodePng } from '../../../engine/authoring/src/rasterize/png.ts'
import {
  checkChainOrder,
  rasterApply,
  applyScreens,
  applyScreenDoc,
  applyScreensTone,
  expandScreenDoc,
  presentCells,
  presentCellField,
  upscaleNearest,
  createImage,
  type RasterImage,
  type HalftoneScreen,
  type ScreenDoc
} from '../../../engine/raster/src/index.ts'
import { offsetPolygon } from '../../../engine/authoring/src/geometry/offset.ts'
import { tonalFieldFromBytes, tonalFieldToImage, type TonalSourceSpec } from '../../../engine/authoring/src/tonal.ts'
import { evalField } from '../../../engine/authoring/src/field.ts'
import { renderToneMap, boostLocalContrast, reliefLevelGrid } from '../../../engine/authoring/src/tone.ts'

export type DocKind = 'shape' | 'figure' | 'raster-chain' | 'camera-plan' | 'palette'

export interface DocCheck {
  ok: boolean
  errors: DocError[]
  closures: CheckResult['closures']
}

function fail(kind: DocKind, errors: readonly DocError[]): never {
  const first = errors[0] as DocError
  const detail = kind + ' doc invalid at ' + first.pointer + ': ' + first.detail + (errors.length > 1 ? ' (+' + String(errors.length - 1) + ' more)' : '')
  throw new SdkError('E_' + kind.toUpperCase().replace('-', '_') + '_DOC_SHAPE', detail)
}

export function defineShapeDoc(input: unknown): ShapeDoc {
  const doc = assertObject(input) as ShapeDoc
  const r = checkShapeDoc(doc)
  if (!r.ok) fail('shape', r.errors)
  return doc
}

export function defineFigureDoc(input: unknown): FigureDoc {
  const doc = assertObject(input) as FigureDoc
  const r = checkFigureDoc(doc)
  if (!r.ok) fail('figure', r.errors)
  return doc
}

export function defineRasterChainDoc(input: unknown): RasterChainDoc {
  const doc = assertObject(input) as RasterChainDoc
  const errors: DocError[] = []
  if (doc.kind !== 'raster-chain') errors.push({ code: 'E_DOC_KIND', pointer: 'kind', detail: 'expected kind "raster-chain"' })
  if (doc.schemaVersion !== 1) errors.push({ code: 'E_DOC_VERSION', pointer: 'schemaVersion', detail: 'schemaVersion must be 1' })
  const order = checkChainOrder(doc.ops ?? [])
  errors.push(...order.errors.map((e) => ({ code: e.code, pointer: 'ops', detail: e.detail })))
  if (!(doc.grid?.cell > 0)) errors.push({ code: 'E_RASTER_GRID', pointer: 'grid.cell', detail: 'cell must be > 0' })
  if (errors.length > 0) fail('raster-chain', errors)
  return doc
}

export function defineCameraPlanDoc(input: unknown): CameraPlan {
  const doc = assertObject(input) as CameraPlan
  const r = checkCameraPlan(doc)
  if (!r.ok) fail('camera-plan', r.errors)
  return doc
}

export function definePaletteDoc(input: unknown): PaletteDoc {
  const doc = assertObject(input) as PaletteDoc
  // 多色标色带在这里展开成稠密 ramps：颜色数学只有 expandBand 一处，渲染侧不认 bands
  if (doc.bands) {
    doc.ramps = { ...doc.ramps }
    for (const [role, band] of Object.entries(doc.bands)) {
      try {
        doc.ramps[role] = expandBand(band)
      } catch (err) {
        throw new SdkError('E_PALETTE_BAND', role + ': ' + (err instanceof Error ? err.message : String(err)))
      }
    }
  }
  const errors: DocError[] = []
  if (doc.kind !== 'palette') errors.push({ code: 'E_DOC_KIND', pointer: 'kind', detail: 'expected kind "palette"' })
  for (const [role, colorList] of Object.entries(doc.ramps ?? {})) {
    if (!Array.isArray(colorList) || colorList.length < 2) {
      errors.push({ code: 'E_PALETTE_RAMP', pointer: 'ramps.' + role, detail: 'a ramp needs >= 2 ordered colors' })
      continue
    }
    colorList.forEach((hex, i) => {
      try {
        parseHex(hex)
      } catch (err) {
        errors.push({ code: 'E_PALETTE_HEX', pointer: 'ramps.' + role + '[' + i + ']', detail: String(err) })
      }
    })
  }
  if (errors.length > 0) fail('palette', errors)
  return doc
}

/** 只校验：给 doc 与 kind，返回结构化错误；不起浏览器、不渲一帧。 */
export function checkDoc(doc: unknown, kind?: DocKind, palette?: PaletteDoc): DocCheck {
  const d = assertObject(doc) as { kind?: string }
  const k = (kind ?? d.kind) as DocKind
  const merge = (base: CheckResult): DocCheck => {
    if (!palette) return toCheck(base)
    const extra = checkLevelsAgainstPalette(d as ShapeDoc, palette.ramps)
    const errors = [...base.errors, ...extra.errors]
    return { ok: errors.length === 0, errors, closures: base.closures }
  }
  switch (k) {
    case 'shape':
      return merge(checkShapeDoc(d as ShapeDoc))
    case 'figure':
      return merge(checkFigureDoc(d as FigureDoc))
    case 'camera-plan':
      return toCheck(checkCameraPlan(d as CameraPlan))
    case 'raster-chain': {
      const chain = d as RasterChainDoc
      const order = checkChainOrder(chain.ops ?? [])
      return {
        ok: order.ok,
        errors: order.errors.map((e) => ({ code: e.code, pointer: 'ops', detail: e.detail })),
        closures: { totalPaths: 0, closedPaths: 0, levels: {} }
      }
    }
    case 'palette': {
      try {
        definePaletteDoc(d)
        return { ok: true, errors: [], closures: { totalPaths: 0, closedPaths: 0, levels: {} } }
      } catch (err) {
        return {
          ok: false,
          errors: [{ code: 'E_PALETTE_DOC_SHAPE', pointer: '/', detail: err instanceof Error ? err.message : String(err) }],
          closures: { totalPaths: 0, closedPaths: 0, levels: {} }
        }
      }
    }
    default:
      return {
        ok: false,
        errors: [{ code: 'E_DOC_KIND', pointer: 'kind', detail: 'unknown doc kind "' + String(k) + '"' }],
        closures: { totalPaths: 0, closedPaths: 0, levels: {} }
      }
  }
}

function toCheck(r: CheckResult): DocCheck {
  return { ok: r.ok, errors: r.errors, closures: r.closures }
}

export interface FilmSpec {
  id: string
  fps?: number
  canvas: { width: number; height: number }
  /** 输出放大倍数（整数），栅格链产出的图按它放大；给了 present 时它就是「每格输出像素」 */
  upscale?: number
  /**
   * 点阵呈现：把「每格一色」的格图落成成品像素。
   * square = 留缝方块（gap 单位是输出像素）；dot = 圆点（radius 是点半径占格宽的比例）。
   * 不给就保持整数倍最近邻放大（旧行为，逐字节不变）。
   */
  present?: { mode: 'square' | 'dot'; gap?: number; radius?: number; samples?: number }
  /** 采样网格边长（design 单位）；缺省取栅格链的 grid.cell */
  cell?: number
  /** 音调直通路径的底色音调（背景墨量），默认 0 */
  baseTone?: number
  /**
   * 网点屏（raster.halftone）：在**输出分辨率**上把画面重新打成网点。
   * 与栅格链是两段：链在图元网格上算（quantize/dither），屏在放大后的像素上算（点径必须连续）。
   */
  screens?: HalftoneScreen[]
  /**
   * 位图音调源（path A）：给了它就不再渲染文档，画面明度直接来自这张位图。
   * 引擎只吃字节，不读文件——文件读取属于调用方。
   */
  tonal?: { spec: TonalSourceSpec; bytes: Uint8Array }
  figure?: FigureDoc
  shape?: ShapeDoc
  palette: PaletteDoc
  chain?: RasterChainDoc
  camera?: CameraPlan
  durationFrames?: number
  background?: string
}

export interface ComposedProject {
  /** Project 的 12 字段形状（未跑 zod 校验：本版 composeProject 只保证字段齐备） */
  project: {
    id: string
    fps: number
    width: number
    height: number
    durationFrames: number
    seed: number
    theme: { base: string }
    timeline: Array<{ type: string; id: string; durationFrames: number }>
  }
  /** 装配文档与它们的摘要（真实设计里应进 manifest.assets[]，本版内联携带） */
  assets: {
    figure?: { id: string; sha256: string }
    shape?: { id: string; sha256: string }
    rasterChain?: { id: string; sha256: string }
    camera?: { id: string; sha256: string }
    palette: { id: string; sha256: string }
  }
  spec: FilmSpec
}

export function composeProject(spec: FilmSpec): ComposedProject {
  if (!spec.palette) throw new SdkError('E_FILM_SPEC', 'composeProject needs a palette doc')
  const fps = spec.fps ?? 24
  const durationFrames = spec.durationFrames ?? 1
  const assets: ComposedProject['assets'] = {
    palette: { id: spec.palette.id, sha256: digestOf(spec.palette) }
  }
  if (spec.figure) assets.figure = { id: spec.figure.id, sha256: digestOf(spec.figure) }
  if (spec.shape) assets.shape = { id: spec.shape.id, sha256: digestOf(spec.shape) }
  if (spec.chain) assets.rasterChain = { id: spec.chain.id, sha256: digestOf(spec.chain) }
  if (spec.camera) assets.camera = { id: spec.camera.id, sha256: digestOf(spec.camera) }
  return {
    project: {
      id: spec.id,
      fps,
      width: spec.canvas.width,
      height: spec.canvas.height,
      durationFrames,
      seed: 0,
      theme: { base: 'light-editorial' },
      timeline: [{ type: 'shot', id: spec.figure?.id ?? spec.shape?.id ?? 'shot', durationFrames }]
    },
    assets,
    spec
  }
}

export interface FramesResult {
  frames: Array<{ index: number; path: string; sha256: string }>
  observations: {
    uniqueColors: number
    paletteSize: number
    gridRemainder: { cell: number; x: number; y: number; w: number; h: number }
    ops: string[]
    warnings: string[]
    layers: number
  }
}

export interface RenderOptions {
  range?: FrameRange
  segments?: Array<{ from: number; to: number }>
  outDir: string
}

export type FrameRange = number | [number, number | null]

/** 高层：只出帧。 */
export async function renderFrames(project: ComposedProject, opts: RenderOptions): Promise<FramesResult> {
  const { spec } = project
  const range = normaliseRange(opts.range, spec.durationFrames ?? 1)
  mkdirSync(opts.outDir, { recursive: true })
  const palette = spec.palette
  const chain = spec.chain
  const gridRemainder = chain
    ? (checkGridAlign(chain.grid, spec.canvas).closures.gridRemainder as FramesResult['observations']['gridRemainder'])
    : { cell: 1, x: 0, y: 0, w: 0, h: 0 }
  if (chain) {
    const align = checkGridAlign(chain.grid, spec.canvas)
    if (!align.ok) {
      const first = align.errors[0] as DocError
      throw new SdkError('E_RASTER_GRID', first.pointer + ': ' + first.detail)
    }
  }
  const frames: FramesResult['frames'] = []
  let lastObs = { uniqueColors: 0, ops: chain?.ops.map((o) => o.op) ?? [], warnings: [] as string[], layers: 0 }
  for (let frame = range[0]; frame <= range[1]; frame++) {
    const drawn = drawFrame(spec, frame)
    const png = encodePng(drawn.image)
    const path = join(opts.outDir, 'frame-' + String(frame).padStart(5, '0') + '.png')
    mkdirSync(dirname(path), { recursive: true })
    writeFileSync(path, png)
    frames.push({ index: frame, path, sha256: createHash('sha256').update(png).digest('hex') })
    lastObs = { ...drawn.observations, warnings: drawn.observations.warnings }
  }
  const paletteSize = Object.values(palette.ramps).reduce((n, l) => n + l.length, 0)
  return {
    frames,
    observations: {
      uniqueColors: lastObs.uniqueColors,
      paletteSize,
      gridRemainder,
      ops: lastObs.ops,
      warnings: lastObs.warnings,
      layers: lastObs.layers
    }
  }
}

/**
 * 单帧成像：求解 → 直接按采样网格落格 → 栅格链 → 整数倍放大。
 *
 * 与上一版的区别是架构性的：不再「在 design 分辨率做抗锯齿合成、再按格投票缩小」。
 * 网格就是采样网格（设计文档 §3.1.3 的原文），每个格子按子扫描线算覆盖率、过阈值落色。
 * 收益：边界归属由几何决定、描边宽度是整数格、不再出现投票出来的第三种颜色。
 */
export function drawFrame(
  spec: FilmSpec,
  frame: number,
  opts: { ownerMap?: Int32Array } = {}
): { image: RasterImage; observations: { uniqueColors: number; ops: string[]; warnings: string[]; layers: number }; ownerIds?: string[] } {
  const doc = spec.figure ?? spec.shape
  if (!doc && !spec.tonal) throw new SdkError('E_FILM_SPEC', 'film spec carries neither a doc nor a tonal source')
  const cell = spec.cell ?? spec.chain?.grid.cell ?? 4
  if (spec.canvas.width % cell !== 0 || spec.canvas.height % cell !== 0) {
    throw new SdkError('E_RASTER_GRID', 'canvas ' + spec.canvas.width + 'x' + spec.canvas.height + ' is not a multiple of cell ' + cell)
  }
  const cols = spec.canvas.width / cell
  const rows = spec.canvas.height / cell
  const camera = spec.camera ? cameraSolve(spec.camera, frame, { totalFrames: spec.durationFrames ?? 1 }) : null
  let observationsOut = { uniqueColors: 0, ops: [] as string[], warnings: [] as string[], layers: 0 }
  let image: RasterImage
  let imageAlt: Uint8ClampedArray | undefined
  /** 归属表在「逐格落色」分支里生成；返回给调用方做诊断 */
  let ownerIdsList: string[] | undefined

  if (spec.tonal) {
    // path A：画面明度来自位图音调源，不再渲染文档
    const tonal = tonalFieldFromBytes(spec.tonal.spec, spec.tonal.bytes, spec.canvas)
    image = tonalFieldToImage(tonal)
    observationsOut.warnings.push('tonal: ' + spec.tonal.spec.id + ' ' + spec.tonal.spec.width + 'x' + spec.tonal.spec.height)
  } else if (spec.chain?.screen) {
    // 音调直通：先渲成 0..1 连续音调表，再交由网点屏采样（音调分辨率不再受 ramp 档数限制）
    const solved = shapeSolve(doc as ShapeDoc | FigureDoc, { frame, cell })
    observationsOut.layers = solved.layers.length
    const screenDoc = spec.chain.screen as ScreenDoc
    // maxLevel（音调归一化分母）必须来自调色板里的 ramp 长度，不能用 solve 里的默认 3 档：
    // 少了这一步，5 档 ramp 的 level 会被除以 2 直接饱和成 1.0（实测脸区格音调 1.000）。
    const toneLayers = solved.layers.map((l) => ({
      ...l,
      maxLevel: Math.max(1, (spec.palette.ramps[l.role]?.length ?? 3) - 1)
    }))
    const tone = renderToneMap(toneLayers, spec.canvas.width, spec.canvas.height, {
      cell,
      anchor: spec.chain.grid.anchor ?? [0, 0],
      base: spec.baseTone ?? 0
    })
    const boosted = screenDoc.edgeBoost
      ? boostLocalContrast(tone, screenDoc.edgeBoost.radiusPx, screenDoc.edgeBoost.amount)
      : tone
    const screened = applyScreensTone(boosted, expandScreenDoc(screenDoc), (h) => resolveScreenColor(spec.palette, h))
    image = screened.image
    observationsOut.warnings.push(
      'tone-path: ' + tone.width + 'x' + tone.height + ' dots=' + screened.observations.dots +
      ' radiusUsed=[' + screened.observations.radiusUsed.map((n) => n.toFixed(3)).join(',') + ']' +
      (screenDoc.edgeBoost ? ' edgeBoost=' + screenDoc.edgeBoost.amount : '')
    )
  } else {
    const solved = shapeSolve(doc as ShapeDoc | FigureDoc, { frame, cell })
    observationsOut.layers = solved.layers.length
    const canvas = createCellCanvas(cols, rows, cell, spec.chain?.grid.anchor ?? [0, 0], parseRgba(spec.background ?? '#f0e9dc'))
    // 归属表与图层一一对应：索引即 ownerId，绘制顺序即覆盖顺序（后画的赢）
    const ownerIds = solved.layers.map((l) => l.id)
    // 格内渐变的第二色通道（作者声明那条路）：只有声明了 present.gradient 才分配
    if (spec.present?.gradient) canvas.alt = new Uint8ClampedArray(cols * rows * 4)
    // 格内渐变要知道「哪些格被画过」——复用落色点的归属回读，不另建一套判定
    const gradOwner = spec.present?.gradient ? new Int32Array(cols * rows).fill(-1) : undefined
    imageAlt = canvas.alt
    ownerIdsList = ownerIds
    for (const layer of solved.layers) {
      if (layer.inset) {
        // 形体光照：部件覆盖率 − 内缩轮廓覆盖率 = 沿轮廓的环
        const cov = coverageOf(layer.polygon, canvas)
        const inner = offsetPolygon(layer.polygon, -layer.inset.widthCells * cell, 2)
        const covIn = coverageOf(inner, canvas)
        const ring = new Float32Array(cov.length)
        for (let i = 0; i < cov.length; i++) ring[i] = Math.max(0, (cov[i] as number) - (covIn[i] as number))
        paintCoverage(canvas, ring, rampColor(spec.palette, layer.role, layer.inset.level), {
          threshold: 0.5,
          ownerMap: opts.ownerMap,
          ownerId: opts.ownerMap ? ownerIds.indexOf(layer.id) : undefined
        })
        continue
      }
      // 引擎推导的明暗场（relief）此前只接在网点输出上；每格取色这里补上同一条值。
      // 没有 relief 的层保持原路径（gradient / field / terminator），旧行为不变。
      const anchor = spec.chain?.grid.anchor ?? [0, 0]
      const relief =
        layer.reliefField && !layer.inset ? reliefLevelGrid(layer, cols, rows, cell, anchor) : null
      const colorAt = relief
        ? (cx: number, cy: number): [number, number, number, number] => {
            const col = Math.floor((cx - anchor[0]) / cell)
            const row = Math.floor((cy - anchor[1]) / cell)
            const i = row * cols + col
            const lv = relief[i] as number | undefined
            return rampColor(spec.palette, layer.role, lv === undefined || Number.isNaN(lv) ? layer.level : lv)
          }
        : levelFunction(spec.palette, layer)
      const ownerIdForGradient = gradOwner ? ownerIds.indexOf(layer.id) : undefined
      const ownerId = opts.ownerMap ? ownerIds.indexOf(layer.id) : undefined
      fillCells(canvas, layer.polygon, paletteColor(spec.palette, layer), {
        clip: layer.clip,
        exclude: layer.exclude,
        colorAt,
        altColor: layer.altLevel === undefined ? undefined : rampColor(spec.palette, layer.role, layer.altLevel),
        ownerMap: ownerIdForGradient ?? opts.ownerMap,
        ownerMap: opts.ownerMap,
        ownerId: ownerId === undefined ? undefined : ownerId
      })
    }
    image = { width: cols, height: rows, data: canvas.data }
    imageAlt = canvas.alt
  }
  if (spec.chain && spec.chain.ops.length > 0) {
    const applied = rasterApply(
      spec.chain,
      image,
      { x: 0, y: 0, w: image.width, h: image.height },
      (id) => (id === spec.palette.id ? flattenRamps(spec.palette) : undefined)
    )
    image = applied.image
    observationsOut = {
      ...observationsOut,
      uniqueColors: applied.observations.uniqueColors,
      ops: applied.observations.ops,
      warnings: [...observationsOut.warnings, ...applied.observations.warnings]
    }
  }
  const upscale = spec.upscale ?? 1
  if (spec.present) {
    const bgc = parseHex(spec.background ?? '#000000')
    const altBuf = spec.present.gradient ? (imageAlt as Uint8ClampedArray | undefined) : undefined
    if (altBuf) {
      image = presentCellField({ cols: image.width, rows: image.height, data: image.data, alt: altBuf, owner: gradOwner }, {
        scale: upscale,
        mode: spec.present.mode,
        gap: spec.present.gap,
        radius: spec.present.radius,
        samples: spec.present.samples,
        gradient: spec.present.gradient,
        background: [bgc.r, bgc.g, bgc.b]
      })
      if (camera && camera.progress > 0) observationsOut.warnings.push('camera progress ' + camera.progress.toFixed(2) + ' is not applied in this build')
      return { image, observations: observationsOut, ownerIds: opts.ownerMap ? ownerIdsList : undefined }
    }
    image = presentCells(image, {
      scale: upscale,
      mode: spec.present.mode,
      gap: spec.present.gap,
      radius: spec.present.radius,
      samples: spec.present.samples,
      background: [bgc.r, bgc.g, bgc.b]
    })
  } else if (upscale !== 1) {
    image = upscaleNearest(image, upscale)
  }
  const resolveColor = (hexOrRole: string): [number, number, number] => resolveScreenColor(spec.palette, hexOrRole)
  const screenDoc = spec.chain?.screen as ScreenDoc | undefined
  const screenAppliedByTone = Boolean(screenDoc && !spec.tonal)
  if (screenDoc && !screenAppliedByTone) {
    const screened = applyScreenDoc(image, screenDoc, resolveColor)
    image = screened.image
    observationsOut.warnings.push(
      'screen(regions): ' + screened.observations.screens.join('+') + ' dots=' + screened.observations.dots +
      ' radiusUsed=[' + screened.observations.radiusUsed.map((n) => n.toFixed(3)).join(',') + ']'
    )
  } else if (spec.screens && spec.screens.length > 0) {
    const screened = applyScreens(image, spec.screens, resolveColor)
    image = screened.image
    observationsOut.warnings.push(
      'screens: ' + screened.observations.screens.join('+') + ' dots=' + screened.observations.dots +
      ' radiusUsed=[' + screened.observations.radiusUsed.map((n) => n.toFixed(3)).join(',') + ']'
    )
  }
  if (camera && camera.progress > 0) observationsOut.warnings.push('camera progress ' + camera.progress.toFixed(2) + ' is not applied in this build')
  return { image, observations: observationsOut, ownerIds: opts.ownerMap ? ownerIdsList : undefined }
}

/** 高层：只编码（CFR；每段首帧 IDR 由 ffmpeg 保证）。本版未接线到成像测试。 */
export async function encodeFrames(
  framesDir: string,
  opts: { fps: number; size: [number, number]; out: string }
): Promise<{ out: string; command: string }> {
  const { spawnSync } = await import('node:child_process')
  const args = [
    '-y',
    '-framerate', String(opts.fps),
    '-i', join(framesDir, 'frame-%05d.png'),
    '-vf', 'scale=' + opts.size[0] + ':' + opts.size[1] + ':flags=neighbor',
    '-c:v', 'libx264',
    '-crf', '18',
    '-pix_fmt', 'yuv420p',
    '-force_key_frames', 'expr:gte(t,n_forced*1)',
    opts.out
  ]
  const r = spawnSync('ffmpeg', args, { encoding: 'utf8' })
  if (r.error) throw new SdkError('E_ENCODE_SPAWN', 'ffmpeg not available: ' + r.error.message)
  if (r.status !== 0) throw new SdkError('E_ENCODE_EXIT', 'ffmpeg exited ' + String(r.status) + ': ' + (r.stderr ?? '').slice(-400))
  return { out: opts.out, command: 'ffmpeg ' + args.join(' ') }
}

/** 高层组合糖：renderFrames + encodeFrames。 */
export async function renderFilm(project: ComposedProject, opts: RenderOptions & { fps: number; size: [number, number]; out: string }): Promise<{ frames: FramesResult; media: { out: string; command: string } }> {
  const frames = await renderFrames(project, opts)
  const media = await encodeFrames(opts.outDir, { fps: opts.fps, size: opts.size, out: opts.out })
  return { frames, media }
}

/** 自述：本版实现了什么、哪些是占位。与 builtin.ts 的「双向一致」尚未接线。 */
export function describe(query: { kind?: DocKind } = {}): Record<string, unknown> {
  const catalog = {
    docs: ['shape', 'figure', 'raster-chain', 'camera-plan', 'palette'],
    builders: ['defineShapeDoc', 'defineFigureDoc', 'defineRasterChainDoc', 'defineCameraPlanDoc', 'definePaletteDoc'],
    verbs: ['renderFrames', 'encodeFrames', 'renderFilm', 'describe'],
    solvers: ['shapeSolve', 'figureSolve', 'cameraSolve', 'rasterApply', 'pixelate'],
    rasterOps: ['threshold', 'quantize', 'dither', 'halftone', 'channel-offset', 'crt', 'grain'],
    implementedOps: ['threshold', 'quantize', 'dither'],
    primitives: {
      note: '本版没有向 builtin.ts 注册新原语；det.* 在 @framegantry/det 里重写了一份（见 demo 回复的重复说明）',
      registered: 0
    }
  }
  if (query.kind) {
    return { kind: query.kind, supported: catalog.docs.includes(query.kind) }
  }
  return catalog
}

/** 把 gradient / field / lighting 三种调制合成「按格心取色」；都没有就返回 undefined（走纯色）。 */
function levelFunction(
  palette: PaletteDoc,
  layer: ResolvedLayer
): ((cx: number, cy: number) => [number, number, number, number]) | undefined {
  const { gradient, field, lighting } = layer
  if (!gradient && !field && !lighting) return undefined
  return (cx: number, cy: number): [number, number, number, number] => {
    let level = layer.level
    if (gradient) {
      const [nx, ny] = gradient.normal
      const { x, y, w, h } = gradient.bbox
      const cxMid = x + w / 2
      const cyMid = y + h / 2
      const half = Math.max(1e-6, (Math.abs(nx) * w) / 2 + (Math.abs(ny) * h) / 2)
      const t = Math.max(0, Math.min(1, ((cx - cxMid) * nx + (cy - cyMid) * ny) / half / 2 + 0.5))
      level = gradient.from + (gradient.to - gradient.from) * t
    }
    if (field) {
      const v = evalField(field.spec, cx, cy)
      const max = Math.max(1, field.maxLevel)
      const t0 = Math.max(0, Math.min(1, level / max))
      const t1 = field.mode === 'mul' ? t0 * (0.5 + v) : t0 * (1 - field.amount) + v * field.amount
      level = Math.max(0, Math.min(1, t1)) * max
    }
    if (lighting) {
      level =
        lighting.baseLevel +
        terminatorBias(cx, cy, {
          center: lighting.center,
          radius: lighting.radius,
          light: lighting.light,
          hi: lighting.hi,
          lo: lighting.lo
        })
    }
    return rampColor(palette, layer.role, level)
  }
}

/** 屏色：支持 #rrggbb 与 palette role（role 取该 ramp 的基档，ramp 只有一档时取它）。 */
function resolveScreenColor(palette: PaletteDoc, hexOrRole: string): [number, number, number] {
  if (/^#[0-9a-fA-F]{6}$/.test(hexOrRole)) {
    const c = parseHex(hexOrRole)
    return [c.r, c.g, c.b]
  }
  const ramp = palette.ramps[hexOrRole]
  if (!ramp || ramp.length === 0) {
    throw new SdkError('E_PALETTE_ROLE', 'screen color "' + hexOrRole + '" is neither #rrggbb nor a palette role')
  }
  const hex = ramp[Math.min(ramp.length - 1, 1)] as string
  const c = parseHex(hex)
  return [c.r, c.g, c.b]
}

function rampColor(palette: PaletteDoc, role: string, level: number): [number, number, number, number] {
  const ramp = palette.ramps[role]
  if (!ramp || ramp.length === 0) {
    throw new SdkError('E_PALETTE_ROLE', 'palette "' + palette.id + '" has no ramp for role "' + role + '"')
  }
  // 连续插值：档位是连续量，按小数部分在相邻两档之间线性插值。
  // 旧实现 Math.round(level) 会把连续量压回整数档——24 档的色带每层实际只用到 1–3 档，
  // 这是「整图只有几十种颜色」的直接原因。色带本身仍由作者声明，没有第二份颜色数学。
  const n = ramp.length
  const x = Math.max(0, Math.min(n - 1, level))
  const i0 = Math.floor(x)
  const i1 = Math.min(n - 1, i0 + 1)
  const f = x - i0
  const a = parseHex(ramp[i0] as string)
  const b = parseHex(ramp[i1] as string)
  return [
    Math.round(a.r + (b.r - a.r) * f),
    Math.round(a.g + (b.g - a.g) * f),
    Math.round(a.b + (b.b - a.b) * f),
    255
  ]
}

function paletteColor(palette: PaletteDoc, layer: ResolvedLayer): [number, number, number, number] {
  const ramp = palette.ramps[layer.role]
  if (!ramp || ramp.length === 0) {
    throw new SdkError('E_PALETTE_ROLE', 'palette "' + palette.id + '" has no ramp for role "' + layer.role + '" (layer ' + layer.id + ')')
  }
  const idx = Math.min(ramp.length - 1, Math.max(0, Math.round(layer.level)))
  const hex = ramp[idx] as string
  const c = parseHex(hex)
  return [c.r, c.g, c.b, 255]
}

function flattenRamps(palette: PaletteDoc): string[] {
  const out: string[] = []
  for (const ramp of Object.values(palette.ramps)) out.push(...ramp)
  return out
}

function parseRgba(hex: string): [number, number, number, number] {
  const c = parseHex(hex)
  return [c.r, c.g, c.b, 255]
}

function normaliseRange(range: FrameRange | undefined, total: number): [number, number] {
  if (range === undefined) return [0, Math.max(0, total - 1)]
  if (typeof range === 'number') return [range, range]
  return [range[0], range[1] === null ? Math.max(0, total - 1) : range[1]]
}

function assertObject(input: unknown): Record<string, unknown> {
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    throw new SdkError('E_DOC_SHAPE', 'doc must be a plain object')
  }
  return input as Record<string, unknown>
}

function digestOf(value: unknown): string {
  return createHash('sha256').update(stableStringify(value)).digest('hex')
}

function stableStringify(value: unknown): string {
  const sort = (v: unknown): unknown => {
    if (Array.isArray(v)) return v.map(sort)
    if (v && typeof v === 'object') {
      const src = v as Record<string, unknown>
      const out: Record<string, unknown> = {}
      for (const k of Object.keys(src).sort()) out[k] = sort(src[k])
      return out
    }
    return v
  }
  return JSON.stringify(sort(value))
}

export { createImage, upscaleNearest, cameraSolve }
