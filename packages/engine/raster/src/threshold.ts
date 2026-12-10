/**
 * raster.threshold —— 色阶阈值：多阶 posterize。
 *
 * levels=2 是二值（黑/白），3/4/5 是多阶。按通道 posterize，所以彩色图不会被压成灰度。
 * 「二值 + 单色 palette」这条用法靠后续 quantize 完成。
 */
import { cloneImage, pixelAt, setPixel, type RasterImage, type Rect } from './image.ts'
import { RasterError } from './image.ts'

export function threshold(src: RasterImage, levels: number, rect?: Rect): RasterImage {
  if (!Number.isInteger(levels) || levels < 2 || levels > 16) {
    throw new RasterError('E_RASTER_THRESHOLD', 'levels must be an integer within [2,16], got ' + String(levels))
  }
  const step = 255 / (levels - 1)
  const out = cloneImage(src)
  const r = rect ?? { x: 0, y: 0, w: src.width, h: src.height }
  for (let y = r.y; y < r.y + r.h; y++) {
    for (let x = r.x; x < r.x + r.w; x++) {
      const p = pixelAt(src, x, y)
      if (p[3] === 0) continue
      setPixel(out, x, y, [posterize(p[0], step), posterize(p[1], step), posterize(p[2], step), p[3]])
    }
  }
  return out
}

export function posterize(c: number, step: number): number {
  return Math.round(Math.round(c / step) * step)
}
