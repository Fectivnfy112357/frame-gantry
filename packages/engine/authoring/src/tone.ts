/**
 * 音调直通（tone pass）：把画面渲染成 0..1 的连续音调表，而不是调色板颜色。
 *
 * 为什么需要它：网点屏只能"看清"它拿到的东西。上一版走的是 RGBA 路径，音调在进屏之前
 * 就被 rampColor 四舍五入到 ramp 档位（实测 2 个角色只剩 8 个亮度值、6 种点径），
 * 于是明暗必然是块面。音调直通把 level 当作连续坐标（level / (ramp.length-1)），不再取整。
 *
 * 另外两个能力也挂在这里：
 *   · 形体光照 formShade：用「到部件边界的距离」（倒角距离变换）做明暗衰减，明暗跟着形体走；
 *   · 内缩环 insetShade：环宽按格给，环内是另一个音调。
 */
import type { ResolvedLayer } from './solve.ts'
import type { Polygon } from './geometry/path.ts'
import { offsetPolygon } from './geometry/offset.ts'
import { evalField } from './field.ts'

export interface ToneMap {
  width: number
  height: number
  /** 0..1 音调 */
  data: Float32Array
}

export interface ToneCanvas {
  cols: number
  rows: number
  cell: number
  anchor: [number, number]
}

/** 倒角距离变换（3-4 近似）：返回每个前景格到最近背景格的曼哈顿加权距离（格）。 */
export function distanceTransform(mask: Float32Array, cols: number, rows: number): Float32Array {
  const INF = 1e9
  const d = new Float32Array(mask.length)
  for (let i = 0; i < mask.length; i++) d[i] = (mask[i] as number) >= 0.5 ? INF : 0
  for (let y = 0; y < rows; y++) {
    for (let x = 0; x < cols; x++) {
      const i = y * cols + x
      let v = d[i] as number
      if (v === 0) continue
      if (x > 0) v = Math.min(v, (d[i - 1] as number) + 3)
      if (y > 0) {
        v = Math.min(v, (d[i - cols] as number) + 3)
        if (x > 0) v = Math.min(v, (d[i - cols - 1] as number) + 4)
        if (x < cols - 1) v = Math.min(v, (d[i - cols + 1] as number) + 4)
      }
      d[i] = v
    }
  }
  for (let y = rows - 1; y >= 0; y--) {
    for (let x = cols - 1; x >= 0; x--) {
      const i = y * cols + x
      let v = d[i] as number
      if (v === 0) continue
      if (x < cols - 1) v = Math.min(v, (d[i + 1] as number) + 3)
      if (y < rows - 1) {
        v = Math.min(v, (d[i + cols] as number) + 3)
        if (x < cols - 1) v = Math.min(v, (d[i + cols + 1] as number) + 4)
        if (x > 0) v = Math.min(v, (d[i + cols - 1] as number) + 4)
      }
      d[i] = v
    }
  }
  for (let i = 0; i < d.length; i++) d[i] = (d[i] as number) / 3
  return d
}

function coverageOfPoly(poly: Polygon, canvas: ToneCanvas, subsamples = 2): Float32Array {
  const cov = new Float32Array(canvas.cols * canvas.rows)
  const pts = poly.points
  if (pts.length < 3) return cov
  let minX = Infinity
  let minY = Infinity
  let maxX = -Infinity
  let maxY = -Infinity
  for (const p of pts) {
    minX = Math.min(minX, p.x)
    minY = Math.min(minY, p.y)
    maxX = Math.max(maxX, p.x)
    maxY = Math.max(maxY, p.y)
  }
  const cell = canvas.cell
  const [ax, ay] = canvas.anchor
  const c0 = Math.max(0, Math.floor((minX - ax) / cell))
  const c1 = Math.min(canvas.cols - 1, Math.floor((maxX - ax) / cell))
  const r0 = Math.max(0, Math.floor((minY - ay) / cell))
  const r1 = Math.min(canvas.rows - 1, Math.floor((maxY - ay) / cell))
  const s = Math.max(1, subsamples)
  const xs: number[] = []
  for (let row = r0; row <= r1; row++) {
    for (let k = 0; k < s; k++) {
      const y = ay + row * cell + ((k + 0.5) / s) * cell
      xs.length = 0
      for (let i = 0; i < pts.length; i++) {
        const a = pts[i] as { x: number; y: number }
        const b = pts[(i + 1) % pts.length] as { x: number; y: number }
        if (a.y <= y === b.y <= y) continue
        xs.push(a.x + ((y - a.y) / (b.y - a.y)) * (b.x - a.x))
      }
      if (xs.length < 2) continue
      xs.sort((m, n) => m - n)
      for (let i = 0; i + 1 < xs.length; i += 2) {
        const sx = xs[i] as number
        const ex = xs[i + 1] as number
        if (ex <= sx) continue
        const cs = Math.max(c0, Math.floor((sx - ax) / cell))
        const ce = Math.min(c1, Math.floor((ex - ax) / cell))
        for (let col = cs; col <= ce; col++) {
          const bx0 = ax + col * cell
          const bx1 = bx0 + cell
          const overlap = Math.min(ex, bx1) - Math.max(sx, bx0)
          if (overlap <= 0) continue
          cov[row * canvas.cols + col] += overlap / cell / s
        }
      }
    }
  }
  return cov
}

export interface ToneRenderOptions {
  cell: number
  anchor?: [number, number]
  /** 底色音调 */
  base?: number
}

/** 把解出来的图层渲染成连续音调表。level 视为 0..maxLevel 的连续坐标，不再取整。 */
export function renderToneMap(layers: readonly ResolvedLayer[], width: number, height: number, opts: ToneRenderOptions): ToneMap {
  const cell = opts.cell
  const cols = Math.floor(width / cell)
  const rows = Math.floor(height / cell)
  const canvas: ToneCanvas = { cols, rows, cell, anchor: opts.anchor ?? [0, 0] }
  const tone = new Float32Array(cols * rows)
  tone.fill(opts.base ?? 0)
  for (const layer of layers) {
    const cov = coverageOfPoly(layer.polygon, canvas, cell === 1 ? 2 : 2)
    const maxLevel = Math.max(1, layer.maxLevel ?? 4)
    if (layer.inset) {
      const inner = offsetPolygon(layer.polygon, -layer.inset.widthCells * cell, 2)
      const covIn = coverageOfPoly(inner, canvas, 2)
      const value = Math.max(0, Math.min(1, layer.inset.level / maxLevel))
      for (let i = 0; i < cov.length; i++) {
        if ((cov[i] as number) >= 0.5 && (covIn[i] as number) < 0.5) tone[i] = value
      }
      continue
    }
    // formShade：用内部距离场做形体明暗
    const fs = layer.formShade
    const dist = fs ? distanceTransform(cov, cols, rows) : null
    for (let row = 0; row < rows; row++) {
      for (let col = 0; col < cols; col++) {
        const i = row * cols + col
        if ((cov[i] as number) < 0.5) continue
        const cx = canvas.anchor[0] + (col + 0.5) * cell
        const cy = canvas.anchor[1] + (row + 0.5) * cell
        let level = layer.level
        if (layer.gradient) {
          const g = layer.gradient
          const [nx, ny] = g.normal
          const { x, y, w, h } = g.bbox
          const mid = { x: x + w / 2, y: y + h / 2 }
          const half = Math.max(1e-6, (Math.abs(nx) * w) / 2 + (Math.abs(ny) * h) / 2)
          const t = Math.max(0, Math.min(1, ((cx - mid.x) * nx + (cy - mid.y) * ny) / half / 2 + 0.5))
          level = g.from + (g.to - g.from) * t
        }
        if (layer.field) {
          const v = evalField(layer.field.spec, cx, cy)
          const amount = layer.field.amount
          if (layer.field.mode === 'mul') level = level * (0.5 + v)
          else if (layer.field.mode === 'add') level = level + (v - 0.5) * amount * maxLevel
          else level = level * (1 - amount) + v * amount * maxLevel
          level = Math.max(0, Math.min(maxLevel, level))
        }
        if (fs && dist) {
          // 距离 0（边界）→ near；距离 >= radiusCells → far
          const k = Math.min(1, (dist[i] as number) / Math.max(0.001, fs.radiusCells))
          const smooth = k * k * (3 - 2 * k)
          level = fs.near + (fs.far - fs.near) * smooth
        }
        if (layer.lighting) {
          const L = layer.lighting
          const [lx, ly] = [L.light.x, L.light.y]
          const r = Math.max(1e-6, L.radius)
          const t = ((cx - L.center.x) * lx + (cy - L.center.y) * ly) / r
          level = L.baseLevel + (t > L.hi ? 1 : t < L.lo ? -1 : 0)
        }
        tone[i] = Math.max(0, Math.min(1, level / maxLevel))
      }
    }
  }
  return { width: cols, height: rows, data: tone }
}

/** 局部对比增强（unsharp）：让 3–4px 的特征在 10px 网点格里仍能改变点径。 */
export function boostLocalContrast(tone: ToneMap, radiusPx: number, amount: number): ToneMap {
  if (!(amount > 0)) return tone
  const { width, height, data } = tone
  const out = new Float32Array(data.length)
  const r = Math.max(1, Math.round(radiusPx))
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      let sum = 0
      let n = 0
      for (let dy = -r; dy <= r; dy++) {
        const yy = y + dy
        if (yy < 0 || yy >= height) continue
        for (let dx = -r; dx <= r; dx++) {
          const xx = x + dx
          if (xx < 0 || xx >= width) continue
          sum += data[yy * width + xx] as number
          n++
        }
      }
      const blur = n > 0 ? sum / n : (data[y * width + x] as number)
      const v = (data[y * width + x] as number) + amount * ((data[y * width + x] as number) - blur)
      out[y * width + x] = v < 0 ? 0 : v > 1 ? 1 : v
    }
  }
  return { width, height, data: out }
}
