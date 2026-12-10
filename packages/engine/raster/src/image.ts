/**
 * 栅格图容器（adapter 级，§4.3 C3 的落点包）。
 *
 * 只有 RGBA8 一种像素格式：本版不引入浮点缓冲，因为「限色闭包」判据本来就是按 8 位通道比的。
 * 所有操作都是「读入一张图 → 返回一张新图」，没有原地修改的隐藏状态，因此同参数同画面。
 */

export interface RasterImage {
  width: number
  height: number
  /** RGBA8，length = width*height*4 */
  data: Uint8ClampedArray
}

export class RasterError extends Error {
  readonly code: string
  constructor(code: string, detail: string) {
    super(code + ': ' + detail)
    this.name = 'RasterError'
    this.code = code
  }
}

export interface Rect {
  x: number
  y: number
  w: number
  h: number
}

export function createImage(
  width: number,
  height: number,
  fill: [number, number, number, number] = [0, 0, 0, 0]
): RasterImage {
  if (!Number.isInteger(width) || !Number.isInteger(height) || width <= 0 || height <= 0) {
    throw new RasterError('E_RASTER_SIZE', 'image size must be positive integers, got ' + width + 'x' + height)
  }
  const data = new Uint8ClampedArray(width * height * 4)
  for (let i = 0; i < width * height; i++) {
    data[i * 4] = fill[0]
    data[i * 4 + 1] = fill[1]
    data[i * 4 + 2] = fill[2]
    data[i * 4 + 3] = fill[3]
  }
  return { width, height, data }
}

export function cloneImage(img: RasterImage): RasterImage {
  return { width: img.width, height: img.height, data: new Uint8ClampedArray(img.data) }
}

export function pixelAt(img: RasterImage, x: number, y: number): [number, number, number, number] {
  const i = (y * img.width + x) * 4
  return [img.data[i] as number, img.data[i + 1] as number, img.data[i + 2] as number, img.data[i + 3] as number]
}

export function setPixel(img: RasterImage, x: number, y: number, rgba: [number, number, number, number]): void {
  const i = (y * img.width + x) * 4
  img.data[i] = rgba[0]
  img.data[i + 1] = rgba[1]
  img.data[i + 2] = rgba[2]
  img.data[i + 3] = rgba[3]
}

/** 整数倍最近邻放大：不插值，所以像素块边界始终落在整数倍网格上（「输出按整数倍放大」的落地）。 */
export function upscaleNearest(img: RasterImage, k: number): RasterImage {
  if (!Number.isInteger(k) || k < 1) throw new RasterError('E_RASTER_SCALE', 'upscale factor must be an integer >= 1')
  if (k === 1) return cloneImage(img)
  const out = createImage(img.width * k, img.height * k)
  for (let y = 0; y < out.height; y++) {
    const sy = Math.floor(y / k)
    for (let x = 0; x < out.width; x++) {
      const sx = Math.floor(x / k)
      setPixel(out, x, y, pixelAt(img, sx, sy))
    }
  }
  return out
}

export function crop(img: RasterImage, rect: Rect): RasterImage {
  if (rect.x < 0 || rect.y < 0 || rect.x + rect.w > img.width || rect.y + rect.h > img.height) {
    throw new RasterError('E_RASTER_RECT', 'crop rect exceeds image bounds')
  }
  const out = createImage(rect.w, rect.h)
  for (let y = 0; y < rect.h; y++) {
    for (let x = 0; x < rect.w; x++) setPixel(out, x, y, pixelAt(img, rect.x + x, rect.y + y))
  }
  return out
}

/** 唯一色计数（忽略全透明像素）：限色闭包判据的观测手段。 */
export function uniqueColors(img: RasterImage, rect?: Rect): { count: number; colors: string[] } {
  const r = rect ?? { x: 0, y: 0, w: img.width, h: img.height }
  const seen = new Set<string>()
  for (let y = r.y; y < r.y + r.h; y++) {
    for (let x = r.x; x < r.x + r.w; x++) {
      const p = pixelAt(img, x, y)
      if (p[3] === 0) continue
      seen.add(p[0] + ',' + p[1] + ',' + p[2])
    }
  }
  return { count: seen.size, colors: [...seen].sort() }
}
