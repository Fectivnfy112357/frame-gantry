/**
 * Node 侧最小离屏光栅器（demo 落点，非成品）。
 *
 * 为什么要有它：现有渲染路径要真 Chrome + HyperFrames，接进来只验证「浏览器能开」不验证
 * 「文档 → 求解 → 栅格链 → 成像」这条链路。这里用 4 条子扫描线做垂直超采样、
 * 水平按像素覆盖比例累积，得到确定的抗锯齿结果（采样点位置固定，不随机）。
 *
 * 已知限制：even-odd 填充、不做裁剪到多边形自身、不支持渐变与文字。
 */
import type { Polygon } from '../geometry/path.ts'
import { RasterError } from '../../../raster/src/image.ts'

export interface Canvas {
  width: number
  height: number
  /** 非预乘 RGBA8 */
  data: Uint8ClampedArray
}

export interface FillOptions {
  /** 0..1 */
  opacity?: number
  /** 垂直超采样条数，默认 4 */
  supersample?: number
  /** 裁剪轮廓：只保留落在此多边形内的像素（cel.shade 的区域必须被部件自身裁掉） */
  clip?: Polygon
}

export function createCanvas(width: number, height: number, fill: [number, number, number, number] = [0, 0, 0, 0]): Canvas {
  if (!Number.isInteger(width) || !Number.isInteger(height) || width <= 0 || height <= 0) {
    throw new RasterError('E_RASTER_SIZE', 'canvas size must be positive integers')
  }
  const data = new Uint8ClampedArray(width * height * 4)
  if (fill[3] !== 0) {
    for (let i = 0; i < width * height; i++) {
      data[i * 4] = fill[0]
      data[i * 4 + 1] = fill[1]
      data[i * 4 + 2] = fill[2]
      data[i * 4 + 3] = fill[3]
    }
  }
  return { width, height, data }
}

export function fillPolygon(canvas: Canvas, poly: Polygon, rgba: readonly [number, number, number, number], opts: FillOptions = {}): void {
  const pts = poly.points
  if (pts.length < 3) return
  const opacity = opts.opacity ?? 1
  if (!(opacity > 0)) return
  const ss = Math.max(1, Math.min(8, Math.floor(opts.supersample ?? 4)))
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
  const x0 = Math.max(0, Math.floor(minX) - 1)
  const y0 = Math.max(0, Math.floor(minY) - 1)
  const x1 = Math.min(canvas.width, Math.ceil(maxX) + 1)
  const y1 = Math.min(canvas.height, Math.ceil(maxY) + 1)
  const bw = x1 - x0
  const bh = y1 - y0
  if (bw <= 0 || bh <= 0) return
  const coverage = new Float32Array(bw * bh)
  const xs: number[] = []
  for (let sy = 0; sy < bh * ss; sy++) {
    const y = y0 + (sy + 0.5) / ss
    xs.length = 0
    for (let i = 0; i < pts.length; i++) {
      const a = pts[i] as { x: number; y: number }
      const b = pts[(i + 1) % pts.length] as { x: number; y: number }
      if (a.y <= y === b.y <= y) continue
      const t = (y - a.y) / (b.y - a.y)
      xs.push(a.x + t * (b.x - a.x))
    }
    if (xs.length < 2) continue
    xs.sort((m, n) => m - n)
    for (let i = 0; i + 1 < xs.length; i += 2) {
      const sx = xs[i] as number
      const ex = xs[i + 1] as number
      if (ex <= sx) continue
      // c 是相对 bbox 原点的列号（coverage 数组的下标），不是画布绝对坐标
      const cStart = Math.max(0, Math.floor(sx - 0.5) - x0)
      const cEnd = Math.min(bw - 1, Math.ceil(ex - 0.5) - x0)
      for (let c = cStart; c <= cEnd; c++) {
        const px0 = x0 + c - 0.5
        const px1 = px0 + 1
        const overlap = Math.min(ex, px1) - Math.max(sx, px0)
        if (overlap <= 0) continue
        const row = Math.floor(sy / ss)
        coverage[row * bw + c] += overlap / ss
      }
    }
  }
  if (opts.clip) clipCoverage(coverage, bw, bh, x0, y0, opts.clip)
  blendCoverage(canvas, coverage, x0, y0, bw, bh, rgba, opacity)
}

/** 逐像素裁剪（奇偶规则，不做边缘抗锯齿——裁剪边由部件自己的描边盖住）。 */
function clipCoverage(
  coverage: Float32Array,
  bw: number,
  bh: number,
  x0: number,
  y0: number,
  clip: Polygon
): void {
  const pts = clip.points
  for (let row = 0; row < bh; row++) {
    const py = y0 + row + 0.5
    for (let c = 0; c < bw; c++) {
      const idx = row * bw + c
      if ((coverage[idx] as number) <= 0) continue
      if (!pointInPolygon(pts, x0 + c + 0.5, py)) coverage[idx] = 0
    }
  }
}

export function pointInPolygon(pts: readonly { x: number; y: number }[], x: number, y: number): boolean {
  let inside = false
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
    const a = pts[i] as { x: number; y: number }
    const b = pts[j] as { x: number; y: number }
    if (a.y > y !== b.y > y && x < ((b.x - a.x) * (y - a.y)) / (b.y - a.y) + a.x) inside = !inside
  }
  return inside
}

function blendCoverage(
  canvas: Canvas,
  coverage: Float32Array,
  x0: number,
  y0: number,
  bw: number,
  bh: number,
  rgba: readonly [number, number, number, number],
  opacity: number
): void {
  const data = canvas.data
  for (let row = 0; row < bh; row++) {
    for (let c = 0; c < bw; c++) {
      const cov = coverage[row * bw + c] as number
      if (cov <= 0.0009) continue
      const a = Math.min(1, cov) * opacity * (rgba[3] / 255)
      if (a <= 0) continue
      const i = ((y0 + row) * canvas.width + (x0 + c)) * 4
      const da = (data[i + 3] as number) / 255
      const oa = a + da * (1 - a)
      if (oa <= 0) continue
      data[i] = (rgba[0] * a + (data[i] as number) * da * (1 - a)) / oa
      data[i + 1] = (rgba[1] * a + (data[i + 1] as number) * da * (1 - a)) / oa
      data[i + 2] = (rgba[2] * a + (data[i + 2] as number) * da * (1 - a)) / oa
      data[i + 3] = oa * 255
    }
  }
}

/** 画一条粗线段（睫毛、发丝、褶皱这类「不是闭合体」的东西）。 */
export function strokeSegment(
  canvas: Canvas,
  a: { x: number; y: number },
  b: { x: number; y: number },
  width: number,
  rgba: readonly [number, number, number, number]
): void {
  const dx = b.x - a.x
  const dy = b.y - a.y
  const l = Math.hypot(dx, dy) || 1
  const nx = (-dy / l) * (width / 2)
  const ny = (dx / l) * (width / 2)
  fillPolygon(canvas, {
    closed: true,
    points: [
      { x: a.x + nx, y: a.y + ny },
      { x: b.x + nx, y: b.y + ny },
      { x: b.x - nx, y: b.y - ny },
      { x: a.x - nx, y: a.y - ny }
    ]
  }, rgba, { supersample: 4 })
}

/** 椭圆多边形（眼睛、腮红、纽扣用；不做真贝塞尔，段数 48 已经足够在 cell 级看不出来）。 */
export function ellipsePolygon(cx: number, cy: number, rx: number, ry: number, segments = 48): Polygon {
  const points = []
  for (let i = 0; i < segments; i++) {
    const t = (i / segments) * Math.PI * 2
    points.push({ x: cx + Math.cos(t) * rx, y: cy + Math.sin(t) * ry })
  }
  return { closed: true, points }
}
