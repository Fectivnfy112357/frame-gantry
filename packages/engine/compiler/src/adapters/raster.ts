/**
 * 栅格通道的接线（C3：本文件只做接线，实现在 @framegantry/raster）。
 *
 * 分工：
 *  - 实现在 packages/engine/raster（图像容器、网格、采样、限色、阈值、抖动、网点、通道、扫描线、颗粒、场）；
 *  - 页面侧 API 由 adapters/raster-page.ts 组装成 window.__renderSdkRaster.api；
 *  - 宿主把它注入 extras.raster / ctx.raster，组件因此不需要（也不允许）import 任何 packages/*。
 *
 * 面板口径：节点 rect 或整帧，
 * 组件不持有任何绝对面板常量。
 */
import type {
  ChannelOffsetOptions,
  DitherOptions,
  FieldSpec,
  FlowVector,
  GridCells,
  GridSpec,
  GrainOptions,
  HalftoneOptions,
  HalftoneResult,
  MaterialScene,
  PixelateOptions,
  PixelateResult,
  RasterImage,
  Rect,
  SampleResult,
  ScanlineOptions
} from '@framegantry/raster/browser'

export const RASTER_VENDOR_FILE = 'vendor/raster.min.js'
export const RASTER_BROWSER_ENTRY = 'packages/engine/raster/src/browser.ts'
export const RASTER_ADAPTER_ENTRY = 'packages/engine/compiler/src/adapters/raster-page.ts'

/** 面板来源：rect（plan）> slot（实例）> frame（整帧）。 */
export type PanelSource = 'rect' | 'frame'

export interface Panel extends Rect {
  source: PanelSource
}

export interface CompositionSize {
  width: number
  height: number
}

/**
 * 装配节点没有指定 rect 时使用整帧。
 */
export function resolvePanel(
  rect: Rect | null | undefined,

  composition: CompositionSize
): Panel {
  if (rect) {
    const bad = checkBox(rect)
    if (bad) throw new Error('E_RASTER_PANEL: rect ' + bad)
    return { x: rect.x, y: rect.y, w: rect.w, h: rect.h, source: 'rect' }
  }
  return { x: 0, y: 0, w: composition.width, h: composition.height, source: 'frame' }
}

function checkBox(box: Partial<Rect>): string | null {
  for (const k of ['x', 'y', 'w', 'h'] as const) {
    const v = box[k]
    if (typeof v !== 'number' || !Number.isFinite(v)) return k + ' must be a finite number, got ' + String(v)
  }
  if ((box.w as number) <= 0 || (box.h as number) <= 0) return 'w/h must be positive, got ' + box.w + 'x' + box.h
  return null
}

/** 页面侧 API 的形状（实现见 adapters/raster-page.ts；两边用同一份类型对账）。 */
export interface RasterPageApi {
  readonly shapeFields: typeof import('@framegantry/raster/browser').shapeFields
  passes(
    image: RasterImage,
    program: import('./raster-passes.ts').RasterProgram
  ): { image: RasterImage; peakBytes: number }
  readonly version: 1
  panel(rect: Rect | null | undefined, composition: CompositionSize): Panel
  grid(spec: GridSpec, rect: Rect): GridCells
  sample(img: RasterImage, rect: Rect, spec: GridSpec, filter?: 'nearest' | 'area'): SampleResult
  quantize(img: RasterImage, palette: readonly string[], metric?: 'rgb' | 'weighted', rect?: Rect): RasterImage
  threshold(img: RasterImage, levels: number, rect?: Rect): RasterImage
  compositeMaterials(scene: MaterialScene): RasterImage
  compositeTiled(
    scene: MaterialScene,
    adaptive?: boolean
  ): { image: RasterImage; tiles: number; refined: number; positions: number }
  inspectMaterials(scene: MaterialScene, layerId: string): { image: RasterImage; contribution: Float32Array }
  fieldValue(spec: FieldSpec, x: number, y: number): number
  fieldFlow(spec: FieldSpec, x: number, y: number, eps?: number): FlowVector
  pixelate(img: RasterImage, rect: Rect, opts: PixelateOptions): PixelateResult
  dither(img: RasterImage, palette: readonly string[], opts: DitherOptions, rect?: Rect): RasterImage
  halftone(tone: RasterImage, opts: HalftoneOptions): HalftoneResult
  channelOffset(img: RasterImage, opts: ChannelOffsetOptions): RasterImage
  scanlines(img: RasterImage, opts: ScanlineOptions): RasterImage
  /** CRT 曲率（真实几何变形）：1 = 中性，>1 桶形鼓起 */
  crtCurvature(img: RasterImage, opts: { curvature: number; rect?: Rect }): RasterImage
  /** 是否引擎签发的图（结构相同但非引擎生成的对象为 false） */
  isImage(x: unknown): boolean
  /** 图像字节的**拷贝**：读得到，写不回（受控纹理源用它上传） */
  bytes(img: RasterImage): Uint8ClampedArray
  grain(img: RasterImage, opts: GrainOptions): RasterImage
  create(w: number, h: number, fill?: [number, number, number, number]): RasterImage
  setPixel(img: RasterImage, x: number, y: number, rgba: [number, number, number, number]): void
  pixelAt(img: RasterImage, x: number, y: number): [number, number, number, number]
  upscale(img: RasterImage, k: number): RasterImage
  crop(img: RasterImage, rect: Rect): RasterImage
  parseColor(hex: string): { r: number; g: number; b: number; a: number }
}
