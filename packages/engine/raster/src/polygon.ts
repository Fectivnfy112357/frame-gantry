/**
 * 多边形栅格化与覆盖率（N5 的 fillPoly 对账 / N7 的内存峰值）。
 *
 * 扫描线不自写：交给 @thi.ng/rasterize 的 fillPoly（Darel Rex Finley 的整数扫描线）。
 * 本文件只做两件事：把格子包围盒放大成 s×s 的采样网格；把采样结果数成覆盖率。
 *
 * N7 的边界：每算一个多边形分配 width·height·s² 字节的 Uint8 采样网格，
 * 峰值与 s² 成正比。超限**显式报错**（E_RASTER_MEMORY），不是等 OOM。
 * 上限值是建议值（待标定），不是已裁决阈值。
 */
import { fillPoly } from '@thi.ng/rasterize'
import { createImage, setPixel, type RasterImage, type Rect, RasterError } from './image.ts'

/** 建议上限（字节）：**待标定**，不是已裁决阈值。 */
export const COVERAGE_BYTE_LIMIT = 64 * 1024 * 1024

/** 峰值字节数：width × height × subsamples²（一个 Uint8 采样网格）。 */
export function coveragePeakBytes(width: number, height: number, subsamples: number): number {
  if (!Number.isInteger(width) || !Number.isInteger(height) || width <= 0 || height <= 0) {
    throw new RasterError('E_RASTER_SIZE', 'size must be positive integers, got ' + width + 'x' + height)
  }
  if (!Number.isInteger(subsamples) || subsamples < 1) {
    throw new RasterError('E_RASTER_SUBSAMPLES', 'subsamples must be an integer >= 1, got ' + String(subsamples))
  }
  return width * height * subsamples * subsamples
}

export interface CoverageOptions {
  /** 每个像素每边的采样数；默认 4 */
  subsamples?: number
  /** 建议上限（字节）；缺省 COVERAGE_BYTE_LIMIT */
  byteLimit?: number
}

export interface CoverageResult {
  width: number
  height: number
  subsamples: number
  /** 每个像素的覆盖率 [0,1] */
  coverage: Float32Array
  /** 本次分配的采样网格字节数（N7 的读数） */
  peakBytes: number
}

/** fillPoly 只认 IGrid2D：给它的宿主只需 size 与 setAtUnsafe。 */
interface SampleGrid {
  size: [number, number]
  data: Uint8Array
  setAtUnsafe(x: number, y: number, v: number): void
}

/**
 * 多边形 → 每像素覆盖率。
 * 多边形坐标是**输出像素坐标**（不做 design-space 换算：换算在上游的 grid 里做完）。
 */
export function coverageMask(
  width: number,
  height: number,
  polygon: readonly (readonly [number, number])[],
  opts: CoverageOptions = {}
): CoverageResult {
  if (!Array.isArray(polygon) || polygon.length < 3) {
    throw new RasterError('E_RASTER_POLY', 'polygon needs at least 3 points, got ' + String(polygon?.length))
  }
  const s = opts.subsamples ?? 4
  const peakBytes = coveragePeakBytes(width, height, s)
  const limit = opts.byteLimit ?? COVERAGE_BYTE_LIMIT
  if (peakBytes > limit) {
    throw new RasterError(
      'E_RASTER_MEMORY',
      'coverage grid would need ' +
        peakBytes +
        ' bytes (' +
        width +
        'x' +
        height +
        'x' +
        s +
        '²), limit ' +
        limit +
        ' — lower subsamples or split the region'
    )
  }
  const gw = width * s
  const gh = height * s
  const data = new Uint8Array(gw * gh)
  const grid: SampleGrid = {
    size: [gw, gh],
    data,
    setAtUnsafe(x, y, v) {
      if (x < 0 || y < 0 || x >= gw || y >= gh) return
      data[y * gw + x] = v
    }
  }
  const pts = polygon.map((p) => [p[0] * s, p[1] * s])
  fillPoly(grid as unknown as Parameters<typeof fillPoly>[0], pts as unknown as ArrayLike<number>[], 1)
  const coverage = new Float32Array(width * height)
  const denom = s * s
  for (let py = 0; py < height; py++) {
    for (let px = 0; px < width; px++) {
      let hits = 0
      for (let sy = 0; sy < s; sy++) {
        const row = (py * s + sy) * gw + px * s
        for (let sx = 0; sx < s; sx++) if (data[row + sx] === 1) hits += 1
      }
      coverage[py * width + px] = hits / denom
    }
  }
  return { width, height, subsamples: s, coverage, peakBytes }
}

export interface FillPolygonOptions extends CoverageOptions {
  /** 覆盖率阈值（>= 即落色）；默认 0.5 */
  threshold?: number
  /** 只在 rect 内写；缺省整幅 */
  rect?: Rect
}

/** 覆盖率 ≥ 阈值处落色（覆盖来源见 coverageMask）。 */
export function fillPolygon(
  img: RasterImage,
  polygon: readonly (readonly [number, number])[],
  rgba: [number, number, number, number],
  opts: FillPolygonOptions = {}
): CoverageResult {
  const r = opts.rect ?? { x: 0, y: 0, w: img.width, h: img.height }
  if (r.x < 0 || r.y < 0 || r.x + r.w > img.width || r.y + r.h > img.height) {
    throw new RasterError('E_RASTER_RECT', 'fill rect exceeds image bounds')
  }
  const local = polygon.map((p) => [p[0] - r.x, p[1] - r.y] as [number, number])
  const cov = coverageMask(r.w, r.h, local, {
    ...(opts.subsamples === undefined ? {} : { subsamples: opts.subsamples }),
    ...(opts.byteLimit === undefined ? {} : { byteLimit: opts.byteLimit })
  })
  const threshold = opts.threshold ?? 0.5
  for (let y = 0; y < r.h; y++) {
    for (let x = 0; x < r.w; x++) {
      if ((cov.coverage[y * r.w + x] as number) >= threshold) setPixel(img, r.x + x, r.y + y, rgba)
    }
  }
  return cov
}

/** 空白图画布（给 fillPolygon 用；与 createImage 同义，但语义更明确）。 */
export function blank(width: number, height: number, fill: [number, number, number, number]): RasterImage {
  return createImage(width, height, fill)
}
