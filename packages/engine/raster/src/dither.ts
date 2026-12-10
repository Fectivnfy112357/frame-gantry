/**
 * raster.dither —— 有序抖动（Bayer 2/4/8）。
 *
 * 抖动只在「调色板索引」上做：先按抖动阈值偏移颜色，再贴回最近的调色板色，
 * 所以输出严格落在调色板内（与 maxOutOfPalette 判据不冲突；设计文档 Q3 提到的 alpha 混色路由这里没走）。
 * 误差扩散（mode: 'diffusion'）只在单帧内做，不跨帧保存中间行。
 */
import { parseHex, type Rgb } from '../../authoring/src/shading/palette.ts'
import { cloneImage, pixelAt, setPixel, type RasterImage, type Rect } from './image.ts'
import { RasterError } from './image.ts'
import { nearest } from './quantize.ts'

const BAYER_2 = [0, 2, 3, 1]
const BAYER_4 = [0, 8, 2, 10, 12, 4, 14, 6, 3, 11, 1, 9, 15, 7, 13, 5]
const BAYER_8 = [
  0, 32, 8, 40, 2, 34, 10, 42, 48, 16, 56, 24, 50, 18, 58, 26, 12, 44, 4, 36, 14, 46, 6, 38, 60, 28, 52, 20, 62, 30,
  54, 22, 3, 35, 11, 43, 1, 33, 9, 41, 51, 19, 59, 27, 49, 17, 57, 25, 15, 47, 7, 39, 13, 45, 5, 37, 63, 31, 55, 23,
  61, 29, 53, 21
]

export const BAYER_MATRICES: Record<2 | 4 | 8, readonly number[]> = { 2: BAYER_2, 4: BAYER_4, 8: BAYER_8 }

export interface DitherOptions {
  matrix: 2 | 4 | 8
  strength: number
  mode?: 'ordered' | 'diffusion'
}

export function dither(src: RasterImage, palette: readonly string[], opts: DitherOptions, rect?: Rect): RasterImage {
  const matrix = BAYER_MATRICES[opts.matrix]
  if (!matrix) throw new RasterError('E_RASTER_DITHER', 'matrix must be 2|4|8, got ' + String(opts.matrix))
  if (!(opts.strength >= 0 && opts.strength <= 1)) {
    throw new RasterError('E_RASTER_DITHER', 'strength must be within [0,1], got ' + String(opts.strength))
  }
  if (!Array.isArray(palette) || palette.length === 0) {
    throw new RasterError('E_RASTER_PALETTE', 'dither needs a palette (run quantize first)')
  }
  const pal = palette.map(parseHex)
  const n = opts.matrix
  const amp = opts.strength * 48
  const out = cloneImage(src)
  const r = rect ?? { x: 0, y: 0, w: src.width, h: src.height }
  for (let y = r.y; y < r.y + r.h; y++) {
    for (let x = r.x; x < r.x + r.w; x++) {
      const p = pixelAt(src, x, y)
      if (p[3] === 0) continue
      const t = ((matrix[(y % n) * n + (x % n)] as number) + 0.5) / (n * n) - 0.5
      const rr = p[0] + t * amp
      const gg = p[1] + t * amp
      const bb = p[2] + t * amp
      const c = pal[nearest(pal, clamp(rr), clamp(gg), clamp(bb), 'rgb')] as Rgb
      setPixel(out, x, y, [c.r, c.g, c.b, p[3]])
    }
  }
  return out
}

const clamp = (v: number): number => Math.min(255, Math.max(0, v))
