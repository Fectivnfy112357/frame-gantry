/**
 * raster.pixelate —— 边缘保持栅格化：cell 内取覆盖率主导色，不是简单缩略。
 *
 * 「主导色」按 alpha 加权投票：抗锯齿边缘的像素覆盖率低，权重小，所以细线的颜色不会被
 * 旁边的底色拉灰（edgePreserve 的最小可用实现）。
 */
import { createImage, setPixel, type RasterImage, type Rect } from './image.ts'
import { gridCells, type GridSpec } from './grid.ts'
import { pixelFootprint } from './pixel-footprint.ts'

export interface PixelateOptions {
  grid: GridSpec
  /** 边缘保持：按覆盖率（alpha）加权投票；false 则用均值 */
  edgePreserve?: boolean
}

export interface PixelateResult {
  image: RasterImage
  /** 输出图每格对应 design-space 的 rect 原点，供后续反查 */
  origin: [number, number]
  cell: number
  cols: number
  rows: number
}

export function pixelate(src: RasterImage, rect: Rect, opts: PixelateOptions): PixelateResult {
  const g = gridCells(opts.grid, rect)
  const out = createImage(g.cols, g.rows)
  const edgePreserve = opts.edgePreserve !== false
  const votes = new Map<number, number>()
  for (let gy = 0; gy < g.rows; gy++) {
    for (let gx = 0; gx < g.cols; gx++) {
      const sx0 = g.snapped.x + gx * g.cell
      const sy0 = g.snapped.y + gy * g.cell
      votes.clear()
      const {
        r,
        g: green,
        b,
        alphaWeight,
        coverage
      } = pixelFootprint(src, sx0, sy0, g.cell, edgePreserve ? votes : undefined)
      if (alphaWeight <= 0) {
        setPixel(out, gx, gy, [0, 0, 0, 0])
        continue
      }
      if (edgePreserve && votes.size > 0) {
        let bestKey = -1
        let bestWeight = -1
        for (const [key, w] of votes) {
          if (w > bestWeight) {
            bestWeight = w
            bestKey = key
          }
        }
        setPixel(out, gx, gy, [(bestKey >> 16) & 255, (bestKey >> 8) & 255, bestKey & 255, 255])
      } else {
        setPixel(out, gx, gy, [r / alphaWeight, green / alphaWeight, b / alphaWeight, coverage * 255])
      }
    }
  }
  return { image: out, origin: [g.snapped.x, g.snapped.y], cell: g.cell, cols: g.cols, rows: g.rows }
}
