/**
 * raster.quantize —— 限色到给定调色板（最近邻，确定性）。
 *
 * 不做中位切分：调色板由文档显式给出，所以「用哪些色」是声明而不是聚类结果——
 * 聚类会让同一份文档在不同渲染器上得到不同色板（不可复现）。
 */
import { parseHex, type Rgb } from '../../authoring/src/shading/palette.ts'
import { cloneImage, pixelAt, setPixel, type RasterImage, type Rect } from './image.ts'
import { RasterError } from './image.ts'

export type QuantizeMetric = 'rgb' | 'weighted'

export function quantize(src: RasterImage, palette: readonly string[], metric: QuantizeMetric = 'rgb', rect?: Rect): RasterImage {
  if (!Array.isArray(palette) || palette.length === 0) {
    throw new RasterError('E_RASTER_PALETTE', 'quantize needs a non-empty palette')
  }
  const pal = palette.map(parseHex)
  const out = cloneImage(src)
  const r = rect ?? { x: 0, y: 0, w: src.width, h: src.height }
  for (let y = r.y; y < r.y + r.h; y++) {
    for (let x = r.x; x < r.x + r.w; x++) {
      const p = pixelAt(src, x, y)
      if (p[3] === 0) continue
      const idx = nearest(pal, p[0], p[1], p[2], metric)
      const c = pal[idx] as Rgb
      setPixel(out, x, y, [c.r, c.g, c.b, p[3]])
    }
  }
  return out
}

export function nearest(pal: readonly Rgb[], r: number, g: number, b: number, metric: QuantizeMetric): number {
  let best = 0
  let bestD = Infinity
  for (let i = 0; i < pal.length; i++) {
    const p = pal[i] as Rgb
    const dr = r - p.r
    const dg = g - p.g
    const db = b - p.b
    const d =
      metric === 'weighted'
        ? 0.299 * dr * dr + 0.587 * dg * dg + 0.114 * db * db // 近似亮度加权，不是真 Lab
        : dr * dr + dg * dg + db * db
    if (d < bestD) {
      bestD = d
      best = i
    }
  }
  return best
}
