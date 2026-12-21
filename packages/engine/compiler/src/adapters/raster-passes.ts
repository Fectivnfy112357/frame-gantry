import { bytesOf, createImage, RasterError, type RasterImage } from '@framegantry/raster/browser'
import { COLOR_V1, decodeSrgbV1, encodeSrgbV1 } from '../color/v1.ts'

type Displacement = number | Float64Array
type Operation =
  | { kind: 'resize'; width: number; height: number }
  | { kind: 'blur'; radius: number }
  | { kind: 'warp'; dx: Displacement; dy: Displacement }
  | { kind: 'chroma'; dx: number; dy: number; length: number }
  | { kind: 'mix'; over: string; mask: Uint8Array }
  | { kind: 'clip'; rect: readonly [number, number, number, number] }
type Pass = Readonly<{ id: string; from: string } & Operation>
export type RasterProgram = Readonly<{ passes: readonly Pass[]; byteLimit: number }>
type Size = { width: number; height: number }
type Plane = Size & { pixels: Float32Array }

function reject(reason: string): never {
  throw new RasterError('E_RASTER_PASS', reason)
}
const count = ({ width, height }: Size) => width * height
const sizeOf = (size: Size) => count(size) * 4 * Float32Array.BYTES_PER_ELEMENT
const positive = (v: number) => Number.isSafeInteger(v) && v > 0
function displacement(value: Displacement, n: number) {
  return typeof value === 'number'
    ? Number.isFinite(value)
    : value instanceof Float64Array && value.length === n && value.every(Number.isFinite)
}

// 每个名字只写一次，读者只能引用此前的输出。图像和浮点缓冲均局限在本次调用中。
function plan(source: Size, program: RasterProgram) {
  if (!program || !positive(program.byteLimit) || !Array.isArray(program.passes))
    reject('expected passes and a positive byteLimit')
  const sizes = new Map<string, Size>([['source', source]])
  const last = new Map<string, number>()
  const steps = Array.from(program.passes, (pass: Pass, index: number) => {
    if (!pass || typeof pass.id !== 'string' || !pass.id || sizes.has(pass.id))
      reject('duplicate or missing output at ' + index)
    const p = { ...pass }
    const read = (name: string) => {
      const size = sizes.get(name)
      if (!size) reject(p.id + ' reads an unavailable output')
      last.set(name, index)
      return size
    }
    const input = read(p.from)
    let size = input
    switch (p.kind) {
      case 'resize':
        if (!positive(p.width) || !positive(p.height) || p.width > source.width || p.height > source.height)
          reject(p.id + ' invalid extent')
        size = { width: p.width, height: p.height }
        break
      case 'blur':
        if (!positive(p.radius) || p.radius > Math.max(input.width, input.height)) reject(p.id + ' invalid radius')
        break
      case 'warp':
        if (!displacement(p.dx, count(input)) || !displacement(p.dy, count(input)))
          reject(p.id + ' displacement must match its input')
        break
      case 'chroma':
        if (
          !positive(p.length) ||
          p.length > Math.max(input.width, input.height) ||
          !Number.isFinite(p.dx) ||
          !Number.isFinite(p.dy) ||
          !Number.isFinite(Math.hypot(p.dx, p.dy)) ||
          Math.hypot(p.dx, p.dy) === 0
        )
          reject(p.id + ' invalid chroma direction or length')
        break
      case 'mix': {
        const overlay = read(p.over)
        if (
          input.width !== overlay.width ||
          input.height !== overlay.height ||
          !(p.mask instanceof Uint8Array) ||
          p.mask.length !== count(input)
        )
          reject(p.id + ' mix requires aligned inputs and coverage')
        break
      }
      case 'clip': {
        if (!Array.isArray(p.rect) || p.rect.length !== 4 || !Array.from(p.rect).every(Number.isSafeInteger))
          reject(p.id + ' invalid rectangle')
        const [x, y, w, h] = p.rect
        if (x < 0 || y < 0 || !positive(w) || !positive(h) || x + w > input.width || y + h > input.height)
          reject(p.id + ' clip outside image')
        break
      }
      default:
        reject('unknown raster operation at ' + index)
    }
    sizes.set(p.id, size)
    return { p, size }
  })
  let live = sizeOf(source)
  let peak = 0
  for (const [i, { p, size }] of steps.entries()) {
    if (i < steps.length - 1 && !last.has(p.id)) reject(p.id + ' has no reader')
    const transient = p.kind === 'blur' ? sizeOf(size) + (p.radius + 1) * 8 : 0
    live += sizeOf(size)
    peak = Math.max(peak, live + transient)
    const refs = p.kind === 'mix' && p.over !== p.from ? [p.from, p.over] : [p.from]
    for (const id of refs) if (last.get(id) === i) live -= sizeOf(sizes.get(id)!)
    if (i === steps.length - 1) peak = Math.max(peak, live + count(size) * 4)
    if (!Number.isSafeInteger(peak) || peak > program.byteLimit)
      throw new RasterError('E_RASTER_MEMORY', p.id + ' exceeds intermediate byte budget')
  }
  return { steps, last, peak }
}

function plane({ width, height }: Size): Plane {
  return { width, height, pixels: new Float32Array(width * height * 4) }
}
const linear = Float32Array.from({ length: 256 }, (_, v) => decodeSrgbV1(v / 255))
function decode(source: RasterImage) {
  const input = bytesOf(source)
  const out = plane(source)
  for (let i = 0; i < input.length; i += 4) {
    const a = input[i + 3]! / 255
    for (let k = 0; k < 3; k++) out.pixels[i + k] = linear[input[i + k]!]! * a
    out.pixels[i + 3] = a
  }
  return out
}
function encode({ pixels, width, height }: Plane) {
  const image = createImage(width, height)
  const out = bytesOf(image)
  for (let i = 0; i < pixels.length; i += 4) {
    const a = pixels[i + 3]!
    out[i + 3] = Math.round(a * 255)
    if (out[i + 3]) for (let k = 0; k < 3; k++) out[i + k] = Math.round(encodeSrgbV1(pixels[i + k]! / a) * 255)
  }
  return image
}
const clamp = (x: number, w: number) => Math.max(0, Math.min(w - 1, x))
function sample({ pixels, width, height }: Plane, x: number, y: number, k: number) {
  x = clamp(x, width)
  y = clamp(y, height)
  const u = Math.floor(x),
    v = Math.floor(y),
    fx = x - u,
    fy = y - v
  const a = 4 * (v * width + u) + k,
    b = a + (u + 1 < width ? 4 : 0),
    stride = v + 1 < height ? width * 4 : 0
  return (
    (pixels[a]! * (1 - fx) + pixels[b]! * fx) * (1 - fy) +
    (pixels[a + stride]! * (1 - fx) + pixels[b + stride]! * fx) * fy
  )
}

// 降采样按源像素实际覆盖面积积分，放大按像素中心插值。轴可独立缩放。
function resize(input: Plane, out: Plane) {
  const sx = input.width / out.width,
    sy = input.height / out.height
  for (let y = 0; y < out.height; y++) {
    const top = y * sy,
      bottom = (y + 1) * sy
    for (let x = 0; x < out.width; x++) {
      const left = x * sx,
        right = (x + 1) * sx
      const index = 4 * (y * out.width + x)
      for (let k = 0; k < 4; k++) {
        let v = 0
        for (let j = Math.floor(top); j < bottom; j++) {
          const wy = Math.min(j + 1, bottom) - Math.max(j, top)
          for (let i = Math.floor(left); i < right; i++) {
            const wx = Math.min(i + 1, right) - Math.max(i, left)
            v += wx * wy * sample(input, sx < 1 ? left + (sx - 1) / 2 : i, sy < 1 ? top + (sy - 1) / 2 : j, k)
          }
        }
        out.pixels[index + k] = v / (sx * sy)
      }
    }
  }
}
function blur(input: Plane, out: Plane, radius: number) {
  const weights = Float64Array.from({ length: radius + 1 }, (_, d) => Math.exp(-2 * (d / radius) ** 2))
  const norm = 2 * weights.reduce((sum, w) => sum + w, 0) - 1
  const temp = plane(input)
  function axis(src: Plane, dst: Plane, horizontal: boolean) {
    const { width, height } = src
    for (let y = 0; y < height; y++)
      for (let x = 0; x < width; x++) {
        const i = (y * width + x) * 4
        for (let k = 0; k < 4; k++) {
          let v = 0
          for (let d = -radius; d <= radius; d++) {
            const j = horizontal ? y * width + clamp(x + d, width) : clamp(y + d, height) * width + x
            v += weights[Math.abs(d)]! * src.pixels[j * 4 + k]!
          }
          dst.pixels[i + k] = v / norm
        }
      }
  }
  axis(input, temp, true)
  axis(temp, out, false)
}
const delta = (v: Displacement, i: number) => (typeof v === 'number' ? v : v[i]!)
const luma = (r: number, g: number, b: number) => r * COLOR_V1.luma[0] + g * COLOR_V1.luma[1] + b * COLOR_V1.luma[2]
function apply(p: Pass, input: Plane, out: Plane, planes: ReadonlyMap<string, Plane>) {
  if (p.kind === 'resize') return resize(input, out)
  if (p.kind === 'blur') return blur(input, out, p.radius)
  const src = input.pixels,
    dst = out.pixels
  const norm = p.kind === 'chroma' ? Math.hypot(p.dx, p.dy) : 1
  const other = p.kind === 'mix' ? planes.get(p.over)?.pixels : undefined
  for (let y = 0; y < input.height; y++)
    for (let x = 0; x < input.width; x++) {
      const i = y * input.width + x,
        j = i * 4
      switch (p.kind) {
        case 'warp':
          for (let k = 0; k < 4; k++) dst[j + k] = sample(input, x + delta(p.dx, i), y + delta(p.dy, i), k)
          break
        case 'mix': {
          const t = p.mask[i]! / 255
          for (let k = 0; k < 4; k++) dst[j + k] = src[j + k]! * (1 - t) + other![j + k]! * t
          break
        }
        case 'clip': {
          const [left, top, width, height] = p.rect
          if (x >= left && x < left + width && y >= top && y < top + height)
            for (let k = 0; k < 4; k++) dst[j + k] = src[j + k]!
          break
        }
        case 'chroma': {
          // 只向指定方向传播色度，透明样本不带色，不移动当前像素的亮度和覆盖率。
          let r = 0,
            g = 0,
            b = 0,
            a = 0
          for (let t = 0; t <= p.length; t++) {
            const u = x - t * (p.dx / norm),
              v = y - t * (p.dy / norm)
            r += sample(input, u, v, 0)
            g += sample(input, u, v, 1)
            b += sample(input, u, v, 2)
            a += sample(input, u, v, 3)
          }
          const alpha = src[j + 3]!
          const center = luma(src[j]!, src[j + 1]!, src[j + 2]!)
          const mean = luma(r, g, b),
            gain = a > 0 ? alpha / a : 0
          dst[j] = center + (r - mean) * gain
          dst[j + 1] = center + (g - mean) * gain
          dst[j + 2] = center + (b - mean) * gain
          dst[j + 3] = alpha
        }
      }
    }
}

export function renderRasterPasses(source: RasterImage, program: RasterProgram) {
  const { steps, last, peak } = plan(source, program)
  if (!steps.length) return { image: source, peakBytes: 0 }
  const planes = new Map<string, Plane>([['source', decode(source)]])
  for (const [i, { p, size }] of steps.entries()) {
    const output = plane(size)
    apply(p, planes.get(p.from)!, output, planes)
    if (last.get(p.from) === i) planes.delete(p.from)
    if (p.kind === 'mix' && last.get(p.over) === i) planes.delete(p.over)
    planes.set(p.id, output)
  }
  return { image: encode(planes.get(steps[steps.length - 1]!.p.id)!), peakBytes: peak }
}
