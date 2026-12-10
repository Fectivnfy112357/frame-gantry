/**
 * raster.pixelate —— 边缘保持栅格化：cell 内取覆盖率主导色，不是简单缩略。
 *
 * 「主导色」按 alpha 加权投票：抗锯齿边缘的像素覆盖率低，权重小，所以细线的颜色不会被
 * 旁边的底色拉灰。这就是设计文档说的 edgePreserve 的最小可用实现。
 */
import { createImage, pixelAt, setPixel, type RasterImage, type Rect } from './image.ts'
import { gridCells, type GridSpec } from './grid.ts'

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
  const sums = new Float64Array(4)
  for (let gy = 0; gy < g.rows; gy++) {
    for (let gx = 0; gx < g.cols; gx++) {
      const sx0 = g.snapped.x + gx * g.cell
      const sy0 = g.snapped.y + gy * g.cell
      votes.clear()
      sums.fill(0)
      let totalAlpha = 0
      for (let y = sy0; y < sy0 + g.cell; y++) {
        if (y < 0 || y >= src.height) continue
        for (let x = sx0; x < sx0 + g.cell; x++) {
          if (x < 0 || x >= src.width) continue
          const p = pixelAt(src, x, y)
          const a = p[3] / 255
          if (a <= 0) continue
          totalAlpha += a
          sums[0] += p[0] * a
          sums[1] += p[1] * a
          sums[2] += p[2] * a
          sums[3] += a
          if (edgePreserve) {
            const key = (p[0] << 16) | (p[1] << 8) | p[2]
            votes.set(key, (votes.get(key) ?? 0) + a)
          }
        }
      }
      if (totalAlpha <= 0) {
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
        setPixel(out, gx, gy, [sums[0] / sums[3], sums[1] / sums[3], sums[2] / sums[3], Math.min(255, (totalAlpha / (g.cell * g.cell)) * 255)])
      }
    }
  }
  return { image: out, origin: [g.snapped.x, g.snapped.y], cell: g.cell, cols: g.cols, rows: g.rows }
}
