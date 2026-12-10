/**
 * raster.scanline —— 扫描线（CRT 的线栅那一层）。
 *
 * 只改亮度不改色相：线内的像素按 contrast 压暗，线外的像素原样。
 * 相位由调用方给（帧号），函数本身不读墙钟、不攒状态。
 */
import { cloneImage, pixelAt, setPixel, type RasterImage, type Rect, RasterError } from './image.ts'

export interface ScanlineOptions {
  /** 线周期（像素）：每 period 行一条线 */
  period: number
  /** 线宽（像素，可为小数：按行覆盖率混色） */
  width: number
  /** 压暗比例 0..1：1 = 全黑线 */
  contrast: number
  /** 相位偏移（像素）：帧号驱动的平移 */
  phase?: number
  rect?: Rect
}

export function scanlines(src: RasterImage, opts: ScanlineOptions): RasterImage {
  if (!(opts.period > 0)) throw new RasterError('E_RASTER_SCANLINE', 'period must be > 0, got ' + String(opts.period))
  if (!(opts.width >= 0)) throw new RasterError('E_RASTER_SCANLINE', 'width must be >= 0, got ' + String(opts.width))
  if (!(opts.contrast >= 0 && opts.contrast <= 1)) {
    throw new RasterError('E_RASTER_SCANLINE', 'contrast must be within [0,1], got ' + String(opts.contrast))
  }
  const out = cloneImage(src)
  const r = opts.rect ?? { x: 0, y: 0, w: src.width, h: src.height }
  const phase = (((opts.phase ?? 0) % opts.period) + opts.period) % opts.period
  for (let y = r.y; y < r.y + r.h; y++) {
    // 行在周期内的位置，折算成「被线覆盖的强度」（线宽可为小数 → 覆盖率）
    const local = (((y - phase) % opts.period) + opts.period) % opts.period
    const cover = Math.max(0, Math.min(1, opts.width - local))
    if (cover <= 0) continue
    const k = 1 - opts.contrast * cover
    for (let x = r.x; x < r.x + r.w; x++) {
      const p = pixelAt(src, x, y)
      setPixel(out, x, y, [p[0] * k, p[1] * k, p[2] * k, p[3]])
    }
  }
  return out
}
