/**
 * raster.sample —— 从源图层按网格取值。
 *
 * 两种 filter：
 *   'nearest' —— 取格心像素，最忠实于「点阵」的观感，边不会被糊；
 *   'area'    —— 格内 alpha 加权平均（覆盖率），给后续 threshold/quantize 判覆盖率用。
 *
 * 输出是每格颜色 + 覆盖率两张表，语义转换留给调用方（采样器不猜用途）。
 */
import { pixelAt, type RasterImage, type Rect, RasterError } from './image.ts'
import { gridCells, type GridSpec } from './grid.ts'
import { pixelFootprint } from './pixel-footprint.ts'

export type SampleFilter = 'nearest' | 'area'

export interface SampleResult {
  cols: number
  rows: number
  cell: number
  origin: [number, number]
  /** 每格格心颜色（RGBA，未预乘） */
  color: Uint8ClampedArray
  /** 每格的 alpha 覆盖率 [0,1] */
  coverage: Float32Array
}

export function sampleGrid(
  src: RasterImage,
  rect: Rect,
  grid: GridSpec,
  filter: SampleFilter = 'nearest'
): SampleResult {
  if (filter !== 'nearest' && filter !== 'area') {
    throw new RasterError('E_RASTER_FILTER', 'filter must be "nearest" or "area", got "' + String(filter) + '"')
  }
  const g = gridCells(grid, rect)
  const color = new Uint8ClampedArray(g.cols * g.rows * 4)
  const coverage = new Float32Array(g.cols * g.rows)
  for (let gy = 0; gy < g.rows; gy++) {
    for (let gx = 0; gx < g.cols; gx++) {
      const i = gy * g.cols + gx
      if (filter === 'nearest') {
        const cx = Math.min(src.width - 1, Math.floor(g.snapped.x + (gx + 0.5) * g.cell))
        const cy = Math.min(src.height - 1, Math.floor(g.snapped.y + (gy + 0.5) * g.cell))
        const p = pixelAt(src, Math.max(0, cx), Math.max(0, cy))
        color.set(p, i * 4)
        coverage[i] = p[3] / 255
        continue
      }
      const {
        r,
        g: green,
        b,
        alphaWeight,
        coverage: areaCoverage
      } = pixelFootprint(src, g.snapped.x + gx * g.cell, g.snapped.y + gy * g.cell, g.cell)
      if (alphaWeight > 0) {
        color[i * 4] = r / alphaWeight
        color[i * 4 + 1] = green / alphaWeight
        color[i * 4 + 2] = b / alphaWeight
        color[i * 4 + 3] = areaCoverage * 255
      }
      coverage[i] = areaCoverage
    }
  }
  return { cols: g.cols, rows: g.rows, cell: g.cell, origin: [g.snapped.x, g.snapped.y], color, coverage }
}
