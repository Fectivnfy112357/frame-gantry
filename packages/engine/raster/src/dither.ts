/**
 * raster.dither —— 有序抖动（Bayer 2/4/8）。
 *
 * 抖动只在「调色板索引」上做：先按抖动阈值偏移颜色，再贴回最近的调色板色，
 * 所以输出严格落在调色板内。误差扩散只在单帧内做，不跨帧保存中间行。
 *
 * 矩阵不再手抄：阈值核由 @thi.ng/pixel-dither 的 defBayer 生成（size 2/4/8），
 * 实测它与旧硬编码表的 0..n²−1 排列逐项相同（N5 的单测按此对账）。
 * 库的 orderedDither 是逐通道分层量化（不接受调色板、也没有 strength），
 * 与本模块「偏移后贴回最近调色板色」的契约不同，故只取矩阵生成这一层。
 */
import { defBayer } from '@thi.ng/pixel-dither'
import { parseHex, type Rgb } from './color.ts'
import { cloneImage, pixelAt, setPixel, type RasterImage, type Rect, RasterError } from './image.ts'
import { nearest } from './quantize.ts'

const bayer = (size: 2 | 4 | 8): readonly number[] => defBayer(size).mat.flat()

export const BAYER_MATRICES: Record<2 | 4 | 8, readonly number[]> = { 2: bayer(2), 4: bayer(4), 8: bayer(8) }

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
  if (opts.mode === 'diffusion') {
    // 两行误差缓存仅在本次调用内有效，透明像素不参与传播。
    const row = () => new Float64Array((r.w + 2) * 3)
    let current = row(),
      next = row()
    for (let y = r.y; y < r.y + r.h; y++) {
      for (let x = r.x; x < r.x + r.w; x++) {
        const p = pixelAt(src, x, y)
        if (!p[3]) continue
        const k = (x - r.x + 1) * 3
        const rr = clamp(p[0] + current[k]!),
          gg = clamp(p[1] + current[k + 1]!),
          bb = clamp(p[2] + current[k + 2]!)
        const color = pal[nearest(pal, rr, gg, bb, 'rgb')]!
        setPixel(out, x, y, [color.r, color.g, color.b, p[3]])
        for (const [channel, error] of [rr - color.r, gg - color.g, bb - color.b].entries()) {
          const i = k + channel,
            e = (error * opts.strength) / 16
          current[i + 3] = current[i + 3]! + 7 * e
          next[i - 3] = next[i - 3]! + 3 * e
          next[i] = next[i]! + 5 * e
          next[i + 3] = next[i + 3]! + e
        }
      }
      const previous = current
      current = next
      next = previous.fill(0)
    }
    return out
  }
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
