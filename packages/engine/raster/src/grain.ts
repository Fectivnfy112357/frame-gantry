/**
 * raster.grain —— 胶片颗粒（位置是像素与帧号的纯函数，不用随机数）。
 *
 * 为什么不用 rng：颗粒要在「乱序 seek」下与顺序渲染同帧同画面（DET-008）。
 * 用整数哈希 (x, y, frame, seed) 直接取值，就没有跨帧游标可以错位。
 */
import { cloneImage, pixelAt, setPixel, type RasterImage, type Rect, RasterError } from './image.ts'

export interface GrainOptions {
  /** 抖动幅度 0..1（1 = ±64/255） */
  amount: number
  /** 种子（整数） */
  seed?: number
  /** 帧号（整数，进入哈希） */
  frame?: number
  rect?: Rect
}

/** 32 位整数哈希（xorshift 混合；纯整数运算，跨平台一致）。 */
export function hash3(x: number, y: number, z: number): number {
  let h = (x | 0) * 374761393 + (y | 0) * 668265263 + (z | 0) * 2147483647
  h = (h ^ (h >>> 13)) * 1274126177
  h = h ^ (h >>> 16)
  return h >>> 0
}

export function grain(src: RasterImage, opts: GrainOptions): RasterImage {
  if (!(opts.amount >= 0 && opts.amount <= 1)) {
    throw new RasterError('E_RASTER_GRAIN', 'amount must be within [0,1], got ' + String(opts.amount))
  }
  const seed = opts.seed ?? 0
  const frame = opts.frame ?? 0
  if (!Number.isInteger(seed) || !Number.isInteger(frame)) {
    throw new RasterError('E_RASTER_GRAIN', 'seed and frame must be integers')
  }
  const amp = opts.amount * 64
  const out = cloneImage(src)
  const r = opts.rect ?? { x: 0, y: 0, w: src.width, h: src.height }
  for (let y = r.y; y < r.y + r.h; y++) {
    for (let x = r.x; x < r.x + r.w; x++) {
      const p = pixelAt(src, x, y)
      if (p[3] === 0) continue
      const t = (hash3(x, y, seed + frame * 7919) / 4294967295) * 2 - 1
      const d = t * amp
      setPixel(out, x, y, [p[0] + d, p[1] + d, p[2] + d, p[3]])
    }
  }
  return out
}
