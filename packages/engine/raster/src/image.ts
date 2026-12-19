/**
 * 栅格图容器（adapter 级，C3 的落点包）。
 *
 * 只有 RGBA8 一种像素格式：不引入浮点缓冲，因为「限色闭包」判据本来就是按 8 位通道比的。
 * 所有操作都是「读入一张图 → 返回一张新图」，没有原地修改的隐藏状态，因此同参数同画面。
 */

/**
 * 栅格图：**引擎私有缓冲** + 只读快照。
 *
 * 缓冲存在模块级 WeakMap 里，对象上只有 width/height；`data` 是 getter，每次返回一份**拷贝**
 * （写它不会写回图像）。组件只能经 `pixelAt/setPixel/*` 这些引擎算子读写像素，
 * 拿不到可以原地改的底层字节——受控纹理源因此只消费「引擎签发的图」，不接受结构相同的伪造对象。
 *
 * 注意：TypeMap 里仍声明 `data`，是为了让既有只读用法（`Buffer.from(img.data)`）继续成立；
 * 它的语义是「快照」，不是「可写缓冲」。
 */
export interface RasterImage {
  readonly width: number
  readonly height: number
  /** 只读快照：每次访问都是一份新拷贝，写它不影响图像 */
  readonly data: Uint8ClampedArray
}

/** 引擎签发标记：Symbol.for 让「页面 bundle」与「适配器 bundle」认同一个牌子。 */
const IMAGE_TAG = Symbol.for('framegantry.raster.image.v1')
const BUFFERS = new WeakMap<object, Uint8ClampedArray>()

/** 引擎内部：真正的缓冲（只有本包与引擎注入的页面 API 用它）。 */
export function bytesOf(img: RasterImage): Uint8ClampedArray {
  const buf = BUFFERS.get(img as object)
  if (!buf) throw new RasterError('E_RASTER_NOT_IMAGE', 'object is not an engine-issued raster image')
  return buf
}

/** 是否引擎签发的图（结构相同但非引擎生成的对象一律为 false）。 */
export function isRasterImage(x: unknown): x is RasterImage {
  return !!x && typeof x === 'object' && (x as Record<symbol, unknown>)[IMAGE_TAG] === true && BUFFERS.has(x as object)
}

/** 页面 API 用：返回一份拷贝（可以读、写不回）。 */
export function imageBytes(img: RasterImage): Uint8ClampedArray {
  return new Uint8ClampedArray(bytesOf(img))
}

function attach(width: number, height: number, buf: Uint8ClampedArray): RasterImage {
  const img = { width, height } as RasterImage
  Object.defineProperty(img, IMAGE_TAG, { value: true, enumerable: false })
  Object.defineProperty(img, 'data', {
    enumerable: true,
    configurable: false,
    get() {
      return new Uint8ClampedArray(bytesOf(img))
    }
  })
  BUFFERS.set(img, buf)
  return Object.freeze(img)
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
  return attach(width, height, data)
}

export function cloneImage(img: RasterImage): RasterImage {
  return attach(img.width, img.height, new Uint8ClampedArray(bytesOf(img)))
}

export function pixelAt(img: RasterImage, x: number, y: number): [number, number, number, number] {
  const i = (y * img.width + x) * 4
  const d = bytesOf(img)
  return [d[i] as number, d[i + 1] as number, d[i + 2] as number, d[i + 3] as number]
}

export function setPixel(img: RasterImage, x: number, y: number, rgba: [number, number, number, number]): void {
  const i = (y * img.width + x) * 4
  const d = bytesOf(img)
  d[i] = rgba[0]
  d[i + 1] = rgba[1]
  d[i + 2] = rgba[2]
  d[i + 3] = rgba[3]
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

/** Copy an integer, half-open pixel rectangle; preserve all four channels without resampling. */
export function crop(img: RasterImage, rect: Rect): RasterImage {
  const source = bytesOf(img)
  if (!rect) throw new RasterError('E_RASTER_RECT', 'crop needs a pixel rectangle')
  const { x, y, w, h } = rect
  if (
    ![x, y, w, h].every(Number.isSafeInteger) ||
    x < 0 ||
    y < 0 ||
    w <= 0 ||
    h <= 0 ||
    w > img.width - x ||
    h > img.height - y
  ) {
    throw new RasterError('E_RASTER_RECT', 'crop needs a nonempty integer pixel rectangle inside the image')
  }
  const stride = img.width * 4
  const rowBytes = w * 4
  const result = new Uint8ClampedArray(rowBytes * h)
  for (let row = 0; row < h; row++) {
    const start = (y + row) * stride + x * 4
    result.set(source.subarray(start, start + rowBytes), row * rowBytes)
  }
  return attach(w, h, result)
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
