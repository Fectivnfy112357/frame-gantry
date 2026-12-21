import { grid, mask, morphology, clean, contours, type Mask, type PixelGrid } from './coverage.ts'
import { parseHex } from './color.ts'
import { createImage, bytesOf, upscaleNearest, RasterError } from './image.ts'

type Grid = ReturnType<typeof grid>
type Field = Grid & { values: Float64Array; kind: 'analytic' | 'sampled' | 'implicit'; empty?: true }
function invalid(reason: string): never {
  throw new RasterError('E_RASTER_DISTANCE', reason)
}
function validate(field: Field) {
  const { width, height } = grid(field)
  if (
    field.step === undefined ||
    !field.origin ||
    !['analytic', 'sampled', 'implicit'].includes(field.kind) ||
    (field.empty !== undefined && field.empty !== true) ||
    !(field.values instanceof Float64Array) ||
    field.values.length !== width * height ||
    !field.values.every(Number.isFinite)
  )
    invalid('expected a finite field')
}

// 仅按中心选近邻再补偿覆盖会受扫描方向影响。将查询区域分块，按距离下界
// 剔除整块都不可能最近的候选。子块仅置换父块索引前缀，兄弟块复用同一组种子。
function partialSamples(samples: Uint8Array, width: number, height: number) {
  let clear = 0,
    solid = 0
  for (let i = 0; i < samples.length; i++) {
    if (samples[i] === 0) clear++
    else if (samples[i] === 255) solid++
  }
  const count = samples.length - clear - solid
  if (!count || count === samples.length) return
  const indices = new Int32Array(count)
  for (let i = 0, j = 0; i < samples.length; i++) if (samples[i] !== 0 && samples[i] !== 255) indices[j++] = i
  return function refine(values: Float64Array, inside: boolean) {
    if (!(inside ? clear : solid)) return
    function search(x0: number, x1: number, y0: number, y1: number, n: number) {
      // 小块直接精算；分界只改变搜索工作量。
      if (n <= 4 || (x1 - x0 + 1) * (y1 - y0 + 1) <= 16) {
        for (let y = y0; y <= y1; y++)
          for (let x = x0; x <= x1; x++) {
            const i = y * width + x
            if (samples[i] !== (inside ? 0 : 255)) continue
            let best = values[i]!
            for (let j = 0; j < n; j++) {
              const q = indices[j]!,
                alpha = samples[q]!
              const dx = x - (q % width),
                dy = y - Math.floor(q / width)
              best = Math.min(best, Math.sqrt(dx * dx + dy * dy) + 0.5 - (inside ? alpha : 255 - alpha) / 255)
            }
            values[i] = best
          }
        return
      }
      // 取靠近块中心的参照点 R。对块内任意查询点，候选 Q 胜出须满足
      // dQ < dR + gain/255，其中 gain 对两覆盖字节之差再放宽 1。
      // 半透明字节差最多 253；1/255 远大于有符号 32 位网格上双精度距离的舍入。
      // 平方后 dQ² - dR² ≤ 2 dR gain/255 + 1。左侧是仿射函数，最小值在角点；
      // 右侧按 gain 的符号取 dR 上下界。整数乘积不安全时保留候选。
      const mx = (x0 + x1) / 2,
        my = (y0 + y1) / 2
      let best = Infinity,
        rx = 0,
        ry = 0,
        ra = 0
      for (let j = 0; j < n; j++) {
        const q = indices[j]!,
          x = q % width,
          y = Math.floor(q / width)
        const value = (mx - x) ** 2 + (my - y) ** 2
        if (value < best) {
          best = value
          rx = x
          ry = y
          ra = samples[q]!
        }
      }
      const low = Math.floor(Math.sqrt(Math.max(0, x0 - rx, rx - x1) ** 2 + Math.max(0, y0 - ry, ry - y1) ** 2))
      const high = Math.ceil(Math.sqrt(Math.max(x1 - rx, rx - x0) ** 2 + Math.max(y1 - ry, ry - y0) ** 2))
      let keep = 0
      for (let j = 0; j < n; j++) {
        const q = indices[j]!,
          x = q % width,
          y = Math.floor(q / width)
        const a = (x - rx) * (x + rx - 2 * (x > rx ? x1 : x0)),
          b = (y - ry) * (y + ry - 2 * (y > ry ? y1 : y0))
        const gain = (inside ? 1 : -1) * (samples[q]! - ra) + 1
        if (
          255 * (a + b - 1) <= 2 * gain * (gain < 0 ? low : high) ||
          !Number.isSafeInteger(a) ||
          !Number.isSafeInteger(b)
        ) {
          indices[j] = indices[keep]!
          indices[keep++] = q
        }
      }
      const x = Math.floor(mx),
        y = Math.floor(my)
      search(x0, x, y0, y, keep)
      if (x < x1) search(x + 1, x1, y0, y, keep)
      if (y < y1) search(x0, x, y + 1, y1, keep)
      if (x < x1 && y < y1) search(x + 1, x1, y + 1, y1, keep)
    }
    search(0, width - 1, 0, height - 1, count)
  }
}

// 完全覆盖的种子共享半格修正，可以用两次一维平方距离变换。
// 无种子的行保持无穷，交由下一轴及半透明候选消解。
function transform(spec: Grid, samples: Uint8Array, inside: boolean, partial: ReturnType<typeof partialSamples>) {
  const { width, height } = spec
  const values = new Float64Array(samples.length)
  const length = Math.max(width, height)
  const centers = new Int32Array(length),
    breaks = new Float64Array(length),
    source = new Float64Array(length)
  for (let i = 0; i < samples.length; i++) values[i] = samples[i] === (inside ? 255 : 0) ? 0 : Infinity
  function line(base: number, n: number, stride: number) {
    let k = -1
    for (let q = 0; q < n; q++) {
      const v = values[base + q * stride]!
      if (!Number.isFinite(v)) continue
      let crossing = -Infinity
      while (k >= 0) {
        const p = centers[k]!
        crossing = (q + p + (v - source[p]!) / (q - p)) / 2
        if (crossing > breaks[k]!) break
        k--
      }
      centers[++k] = q
      breaks[k] = crossing
      source[q] = v
    }
    if (k < 0) return
    let active = 0
    for (let q = 0; q < n; q++) {
      while (active < k && breaks[active + 1]! < q) active++
      const p = centers[active]!,
        idx = base + q * stride
      values[idx] = (q - p) ** 2 + source[p]!
    }
  }
  for (let y = 0; y < height; y++) line(y * width, width, 1)
  for (let x = 0; x < width; x++) line(x, height, width)
  for (let i = 0; i < values.length; i++) {
    const value = inside ? samples[i]! : 255 - samples[i]!
    // 本格有覆盖时到本格边缘最多半格，其他中心至少相距一格。
    if (value > 0) values[i] = Math.max(0, 0.5 - value / 255)
    else values[i] = Math.sqrt(values[i]!) - 0.5
  }
  partial?.(values, inside)
  return values
}

function distance(input: Mask): Field {
  const { samples, ...spec } = mask(input)
  const { width, height, step } = spec
  // 确知全空时保留无零线语义，不需要运行距离变换。
  if (!samples.some(Boolean)) {
    const sentinel = (Math.hypot(width, height) + 1) * step
    if (!Number.isFinite(sentinel)) invalid('unrepresentable mask distance')
    return { ...spec, kind: 'sampled', values: new Float64Array(samples.length).fill(sentinel), empty: true }
  }
  const partial = partialSamples(samples, width, height)
  const values = transform(spec, samples, true, partial),
    outside = transform(spec, samples, false, partial)
  // 全满时仍以网格外缘作为最近的空边界。
  for (let i = 0; i < values.length; i++) {
    const x = i % width,
      y = Math.floor(i / width)
    const exterior = Math.min(outside[i]!, x + 0.5, y + 0.5, width - x - 0.5, height - y - 0.5)
    values[i] = (values[i]! - exterior) * step
  }
  if (!values.every(Number.isFinite)) invalid('unrepresentable mask distance')
  return { ...spec, kind: 'sampled', values }
}
function primitive(input: PixelGrid, cx: number, cy: number, hw: number, hh?: number): Field {
  const spec = grid(input)
  if (![cx, cy, hw, hh ?? hw].every(Number.isFinite) || hw <= 0 || (hh ?? hw) <= 0)
    invalid('expected a finite center and positive dimensions')
  const { width, height, origin, step } = spec,
    values = new Float64Array(width * height)
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++) {
      const dx = Math.abs(origin[0] + (x + 0.5) * step - cx),
        dy = Math.abs(origin[1] + (y + 0.5) * step - cy)
      const u = dx - hw,
        v = dy - (hh ?? 0)
      values[y * width + x] =
        hh === undefined
          ? Math.hypot(dx, dy) - hw
          : Math.hypot(Math.max(u, 0), Math.max(v, 0)) + Math.min(0, Math.max(u, v))
    }
  if (!values.every(Number.isFinite)) invalid('unrepresentable analytic distance')
  return { ...spec, values, kind: 'analytic' }
}
function combine(a: Field, b: Field, op: 'union' | 'intersect' | 'subtract' | 'smooth', radius?: number): Field {
  validate(a)
  validate(b)
  if (
    !['union', 'intersect', 'subtract', 'smooth'].includes(op) ||
    a.width !== b.width ||
    a.height !== b.height ||
    a.origin[0] !== b.origin[0] ||
    a.origin[1] !== b.origin[1] ||
    a.step !== b.step
  )
    invalid('invalid operation or mismatched grids')
  if (op === 'smooth' && (!Number.isFinite(radius) || radius! <= 0)) invalid('expected positive smoothing length')
  // 已知空遮罩没有零线，有限占位值不能参与极宽的平滑运算。
  // 全正的解析场可能在网格边缘有覆盖，不能靠扫描符号推断为空。
  if (a.empty || b.empty) {
    const kept = op === 'intersect' ? (a.empty ? a : b) : op === 'subtract' ? a : a.empty ? b : a
    return { ...grid(a), kind: 'implicit', values: kept.values.slice(), ...(kept.empty ? { empty: true } : {}) }
  }
  const values = a.values.map((x, i) => {
    const y = b.values[i]!
    if (op === 'subtract') return Math.max(x, -y)
    if (op === 'intersect') return Math.max(x, y)
    const d = Math.min(x, y)
    // 提取最小值使指数参数恒不为正。
    return op === 'smooth' ? d - radius! * Math.log1p(Math.exp(-Math.abs(x - y) / radius!)) : d
  })
  if (!values.every(Number.isFinite)) invalid('unrepresentable implicit field')
  return { ...grid(a), values, kind: 'implicit' }
}
function gradient(field: Field) {
  validate(field)
  const { width, height, values, step } = field
  const x = new Float64Array(values.length),
    y = new Float64Array(values.length)
  for (let i = 0; i < values.length; i++) {
    const left = i % width === 0 ? i : i - 1,
      right = i % width === width - 1 ? i : i + 1
    const up = i < width ? i : i - width,
      down = i >= values.length - width ? i : i + width
    x[i] = width === 1 ? 0 : (values[right]! - values[left]!) / ((right - left) * step)
    y[i] = height === 1 ? 0 : (values[down]! - values[up]!) / (((down - up) / width) * step)
  }
  if (!x.every(Number.isFinite) || !y.every(Number.isFinite)) invalid('unrepresentable gradient')
  return { x, y }
}
function prepareSampler(field: Field) {
  validate(field)
  const { width, height, step, origin } = grid(field),
    values = field.values.slice()
  // 仅在正向计算的中心与输入完全相同时恢复下标。大原点反算有舍入，
  // 邻近的非中心坐标仍须按设计步长插值，不使用吸附容差。
  function coordinate(position: number, start: number, count: number) {
    const index = Math.max(0, Math.min(count - 1, (position - start) / step - 0.5))
    const nearest = Math.round(index)
    return start + (nearest + 0.5) * step === position ? nearest : index
  }
  return (x: number, y: number) => {
    if (!Number.isFinite(x) || !Number.isFinite(y)) invalid('expected finite position')
    const a = coordinate(x, origin[0], width),
      b = coordinate(y, origin[1], height)
    const u = Math.floor(a),
      v = Math.floor(b)
    if (a === u && b === v) return values[v * width + u]!
    const row = (j: number) =>
      values[j * width + u]! * (1 - (a - u)) + values[j * width + Math.min(u + 1, width - 1)]! * (a - u)
    return row(v) * (1 - (b - v)) + row(Math.min(v + 1, height - 1)) * (b - v)
  }
}
function paint(field: Field, color = '#ffffff', softness = field.step) {
  validate(field)
  if (!Number.isFinite(softness) || softness <= 0) invalid('expected a positive edge width')
  const { r, g, b, a } = parseHex(color)
  const image = createImage(field.width, field.height, [r, g, b, 0]),
    data = bytesOf(image)
  for (let i = 0; i < field.values.length; i++)
    data[4 * i + 3] = field.empty ? 0 : a * Math.max(0, Math.min(1, 0.5 - field.values[i]! / softness))
  return image
}

function palette(
  input: { width: number; height: number; indices: Uint8Array; transparent?: number },
  colors: readonly string[],
  options: { to?: readonly string[]; mix?: number; scale?: number } = {}
) {
  const { width, height } = grid(input)
  const { indices, transparent } = input
  const { to = colors, mix = 0, scale = 1 } = options
  if (
    !(indices instanceof Uint8Array) ||
    indices.length !== width * height ||
    !Array.isArray(colors) ||
    !Array.isArray(to) ||
    !colors.length ||
    colors.length > 256 ||
    colors.length !== to.length ||
    !Number.isFinite(mix) ||
    mix < 0 ||
    mix > 1 ||
    (transparent !== undefined && (!Number.isInteger(transparent) || transparent < 0 || transparent >= colors.length))
  )
    throw new RasterError('E_RASTER_PALETTE', 'invalid indexed image or palette transition')
  if (!Number.isSafeInteger(scale) || scale < 1 || width * height * scale ** 2 > 0x7fffffff)
    throw new RasterError('E_RASTER_SCALE', 'invalid indexed scale')
  const entries = Array.from(colors, (color, i) => {
    const a = parseHex(color),
      b = parseHex(to[i]!)
    return i === transparent
      ? [0, 0, 0, 0]
      : (['r', 'g', 'b', 'a'] as const).map((channel) => a[channel] + mix * (b[channel] - a[channel]))
  })
  const result = createImage(width, height),
    data = bytesOf(result)
  for (let i = 0; i < indices.length; i++) {
    const entry = entries[indices[i]!]
    if (!entry) throw new RasterError('E_RASTER_PALETTE', 'index outside palette at pixel ' + i)
    data.set(entry, i * 4)
  }
  return scale === 1 ? result : upscaleNearest(result, scale)
}

export const shapeFields = Object.freeze({
  morphology,
  clean,
  contours,
  distance,
  circle: (g: PixelGrid, cx: number, cy: number, r: number) => primitive(g, cx, cy, r),
  box: (g: PixelGrid, cx: number, cy: number, hw: number, hh: number) => {
    if (!Number.isFinite(hh)) invalid('missing box height')
    return primitive(g, cx, cy, hw, hh)
  },
  combine,
  gradient,
  prepareSampler,
  paint,
  palette
})
