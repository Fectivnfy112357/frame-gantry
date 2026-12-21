import { contours as isolines } from 'd3-contour'
import { RasterError } from './image.ts'

export interface PixelGrid {
  width: number
  height: number
  step?: number
  origin?: readonly [number, number]
}
export interface Mask extends PixelGrid {
  samples: Uint8Array
}
type Border = 'empty' | 'clamp'
type Operation = 'dilate' | 'erode' | 'open' | 'close'

// 对照实际绘制的乘后加顺序，所有中心都应严格落在各自的两条边内。
// 常规尺度下，两点各有一次乘法和一次加法的舍入，四次误差之和仍小于半格。
// 极端原点或次正规步长才逐格验证，首尾可分辨无法保证中间格也可分辨。
function validAxis(start: number, step: number, count: number) {
  if (!Number.isFinite(start)) return false
  const span = step * count,
    end = start + span
  const extent = Math.max(Math.abs(start), Math.abs(end))
  if (!Number.isFinite(extent) || extent / step > 2 ** 52) return false
  const error = Number.EPSILON * Math.max(extent, span) + Number.MIN_VALUE
  if (step > 8 * error) return true
  let left = start
  for (let i = 0; i < count; i++) {
    const center = start + (i + 0.5) * step,
      right = start + (i + 1) * step
    if (!(left < center && center < right)) return false
    left = right
  }
  return true
}

export function grid(input: PixelGrid) {
  const { width, height, step = 1, origin = [0, 0] } = input ?? {}
  // d3-contour 用有符号整数索引，网格跨度还须能在设计坐标内区分相邻样本。
  if (
    !Number.isSafeInteger(width) ||
    !Number.isSafeInteger(height) ||
    width <= 0 ||
    height <= 0 ||
    width * height > 0x7fffffff ||
    !Number.isFinite(step) ||
    step <= 0 ||
    !Array.isArray(origin) ||
    origin.length !== 2 ||
    !validAxis(origin[0], step, width) ||
    !validAxis(origin[1], step, height)
  )
    throw new RasterError('E_RASTER_GRID', 'expected a finite pixel grid with positive dimensions and spacing')
  return { width, height, step, origin: [origin[0], origin[1]] as const }
}
export function mask(input: Mask) {
  const spec = grid(input)
  if (!(input.samples instanceof Uint8Array) || input.samples.length !== spec.width * spec.height)
    throw new RasterError('E_RASTER_MASK', 'expected one byte of coverage per pixel')
  return { ...spec, samples: input.samples }
}

function level(value: number) {
  if (!Number.isFinite(value) || value <= 0 || value > 255)
    throw new RasterError('E_RASTER_THRESHOLD', 'threshold must be in (0,255]')
  return value
}

// 方形结构元素可分为两次滑动极值，单调队列内每个像素至多进出一次。
function extreme(input: Uint8Array, w: number, h: number, radius: number, dilate: boolean, border: Border) {
  const queue = new Int32Array(Math.max(w, h))
  function sweep(src: Uint8Array, count: number, length: number, stride: number, pitch: number) {
    const dst = new Uint8Array(src.length)
    for (let line = 0; line < count; line++) {
      const base = line * pitch
      let left = 0,
        right = 0,
        next = 0
      for (let i = 0; i < length; i++) {
        while (left < right && queue[left]! < i - radius) left++
        while (next < length && next <= i + radius) {
          const value = src[base + next * stride]!
          while (left < right) {
            const v = src[base + queue[right - 1]! * stride]!
            if (dilate ? v > value : v < value) break
            right--
          }
          queue[right++] = next++
        }
        if (!dilate && border === 'empty' && (i < radius || i + radius >= length)) continue
        dst[base + i * stride] = src[base + queue[left]! * stride]!
      }
    }
    return dst
  }
  return sweep(sweep(input, h, w, 1, w), w, h, w, 1)
}

export function morphology(
  input: Mask,
  operation: Operation,
  radius: number,
  options: { threshold?: number; border?: Border } = {}
) {
  const { samples, ...spec } = mask(input)
  const { width, height, step } = spec
  const { threshold, border = 'empty' } = options
  const pixels = Math.round(radius / step)
  if (
    !['dilate', 'erode', 'open', 'close'].includes(operation) ||
    !['empty', 'clamp'].includes(border) ||
    !Number.isFinite(radius) ||
    radius < 0 ||
    !Number.isSafeInteger(pixels)
  )
    throw new RasterError('E_RASTER_MORPHOLOGY', 'invalid morphology operation, radius or border')
  if (threshold !== undefined) level(threshold)
  const src = threshold === undefined ? samples : samples.map((x) => (x >= threshold ? 255 : 0))
  const pass = (buffer: Uint8Array, dilate: boolean) => extreme(buffer, width, height, pixels, dilate, border)
  const first = pass(src, operation === 'dilate' || operation === 'close')
  return { ...spec, samples: operation === 'open' || operation === 'close' ? pass(first, operation === 'open') : first }
}

// 与等值线取相同连通约定，前景四邻域、背景八邻域，边缘相连的空白不是孔。
export function clean(input: Mask, options: { threshold?: number; minPixels?: number; fillHoles?: boolean } = {}) {
  const { samples, ...spec } = mask(input)
  const { width, height } = spec
  const { threshold = 127.5, minPixels = 1, fillHoles = false } = options
  level(threshold)
  if (!Number.isSafeInteger(minPixels) || minPixels < 1 || typeof fillHoles !== 'boolean')
    throw new RasterError('E_RASTER_MASK', 'invalid component policy')
  const result = samples.map((x) => (x >= threshold ? 255 : 0))
  const seen = new Uint8Array(samples.length),
    queue = new Int32Array(samples.length)
  function flood(foreground: boolean) {
    seen.fill(0)
    for (let i = 0; i < result.length; i++) {
      if (seen[i] || !!result[i] !== foreground) continue
      let count = 1,
        edge = false
      queue[0] = i
      seen[i] = 1
      for (let j = 0; j < count; j++) {
        const p = queue[j]!,
          x = p % width,
          y = Math.floor(p / width)
        if (!x || !y || x === width - 1 || y === height - 1) edge = true
        for (let dy = -1; dy <= 1; dy++)
          for (let dx = -1; dx <= 1; dx++) {
            if ((dx && dy && foreground) || y + dy < 0 || y + dy >= height || x + dx < 0 || x + dx >= width) continue
            const q = p + dy * width + dx
            if (seen[q] || !!result[q] !== foreground) continue
            seen[q] = 1
            queue[count++] = q
          }
      }
      if (foreground ? count < minPixels : !edge)
        for (let j = 0; j < count; j++) result[queue[j]!] = foreground ? 0 : 255
    }
  }
  flood(true)
  if (fillHoles) flood(false)
  return { ...spec, samples: result }
}

export function contours(input: Mask, options: { threshold?: number; smooth?: boolean } = {}) {
  const { samples, width, height, step, origin } = mask(input)
  const threshold = level(options.threshold ?? 127.5),
    smooth = options.smooth ?? false
  if (typeof smooth !== 'boolean') throw new RasterError('E_RASTER_CONTOUR', 'invalid interpolation')
  const trace = isolines().size([width, height])
  const values = Array.from(samples)
  const result = trace.smooth(smooth).contour(values, threshold)
  // 阈值恰等于孤立样本时，线性插值会把该环压成一个点，不能默默删掉。
  if (smooth && Number.isInteger(threshold) && samples.includes(threshold)) {
    const reference = trace.smooth(false).contour(values, threshold)
    if (
      reference.coordinates.length !== result.coordinates.length ||
      reference.coordinates.some((part, i) => part.length !== result.coordinates[i]!.length)
    )
      throw new RasterError('E_RASTER_CONTOUR', 'interpolation collapsed a threshold contour')
  }
  // d3 输出为闭环，且外环为负面积。转换为隐式闭合、外正内负，保留组内孔归属。
  const polygons = result.coordinates.map((part) =>
    part.map((ring) => {
      const points = ring
        .slice(0, -1)
        .reverse()
        .flatMap((p, i, a) => {
          const next = a[(i + 1) % a.length]!
          return p[0] === next[0] && p[1] === next[1]
            ? []
            : [{ x: origin[0] + p[0]! * step, y: origin[1] + p[1]! * step }]
        })
      if (
        points.length < 3 ||
        points.some((p, i) => {
          const next = points[(i + 1) % points.length]!
          return p.x === next.x && p.y === next.y
        })
      )
        throw new RasterError('E_RASTER_CONTOUR', 'collapsed isoline')
      return points
    })
  )
  return {
    polygons,
    rings: polygons.flat(),
    threshold,
    source: 'sampled-isoline' as const,
    smooth,
    fillRule: 'nonzero' as const
  }
}
