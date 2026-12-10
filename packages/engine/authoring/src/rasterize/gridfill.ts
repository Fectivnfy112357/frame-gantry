/**
 * 按「采样网格」直接栅格化（取代「design 分辨率抗锯齿合成 → 再按格投票」的两段式）。
 *
 * 为什么这是架构修正而不是优化：设计文档 §3.1.3 写的是「网格在 design-space 定义」，
 * 网格就是采样网格；旧实现把 design 分辨率当采样分辨率、再把网格当缩小滤镜，
 * 于是每个格子要在一个已经混过色的 4×4 像素块里投票——描边宽度、边界归属全看相位。
 *
 * 现在每个格子直接按子扫描线算覆盖率，覆盖率达到阈值就落色（默认 0.5），
 * 于是：边界归属由几何决定、没有第三种混色、1 格细线不会被投票吃掉。
 */
import type { Polygon } from '../geometry/path.ts'
import { FormError } from '../geometry/bezier.ts'

export interface CellCanvas {
  cols: number
  rows: number
  /** 每格对应 design-space 的边长（必须 > 0 且整除画布） */
  cell: number
  /** 网格原点（design-space） */
  anchor: [number, number]
  data: Uint8ClampedArray
}

export interface FillCellsOptions {
  /** 覆盖率阈值，默认 0.5（大于等于即落色） */
  threshold?: number
  /** 每格垂直子扫描线条数，默认 4 */
  subsamples?: number
  /** 裁剪：只保留落在此多边形内的格子 */
  clip?: Polygon
  /** 排除：与这些多边形相交的格子不落色（用来压掉相邻部件的接缝描边） */
  exclude?: readonly Polygon[]
  opacity?: number
  /** 按格心颜色取色（cel 分档、渐变、抖动都在这里挂） */
  colorAt?: (cx: number, cy: number) => readonly [number, number, number, number]
}

export function createCellCanvas(
  cols: number,
  rows: number,
  cell: number,
  anchor: [number, number],
  fill: readonly [number, number, number, number] = [0, 0, 0, 0]
): CellCanvas {
  if (!Number.isInteger(cols) || !Number.isInteger(rows) || cols <= 0 || rows <= 0) {
    throw new FormError('E_RASTER_SIZE', 'cell canvas size must be positive integers')
  }
  const data = new Uint8ClampedArray(cols * rows * 4)
  for (let i = 0; i < cols * rows; i++) {
    data[i * 4] = fill[0]
    data[i * 4 + 1] = fill[1]
    data[i * 4 + 2] = fill[2]
    data[i * 4 + 3] = fill[3]
  }
  return { cols, rows, cell, anchor, data }
}

/** 覆盖率表：每格 [0,1]，用于诊断与二次决策。 */
export function coverageOf(poly: Polygon, canvas: CellCanvas, subsamples = 4): Float32Array {
  const cov = new Float32Array(canvas.cols * canvas.rows)
  const s = Math.max(1, Math.min(16, Math.floor(subsamples)))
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
        const colStart = Math.max(c0, Math.floor((sx - ax) / cell))
        const colEnd = Math.min(c1, Math.floor((ex - ax) / cell))
        for (let col = colStart; col <= colEnd; col++) {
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

export function fillCells(canvas: CellCanvas, poly: Polygon, rgba: readonly [number, number, number, number], opts: FillCellsOptions = {}): void {
  const cov = coverageOf(poly, canvas, opts.subsamples ?? 4)
  paintCoverage(canvas, cov, rgba, opts)
}

/** 把一张覆盖率表落到 cell canvas 上（分档/裁剪/排除都在这里统一处理）。 */
export function paintCoverage(
  canvas: CellCanvas,
  cov: Float32Array,
  rgba: readonly [number, number, number, number],
  opts: FillCellsOptions = {}
): void {
  const threshold = opts.threshold ?? 0.5
  const opacity = opts.opacity ?? 1
  if (!(opacity > 0)) return
  const cell = canvas.cell
  const [ax, ay] = canvas.anchor
  for (let row = 0; row < canvas.rows; row++) {
    for (let col = 0; col < canvas.cols; col++) {
      const c = cov[row * canvas.cols + col] as number
      if (c < threshold) continue
      const cx = ax + (col + 0.5) * cell
      const cy = ay + (row + 0.5) * cell
      if (opts.clip && !pointInPoly(opts.clip.points, cx, cy)) continue
      if (opts.exclude && opts.exclude.some((p) => pointInPoly(p.points, cx, cy))) continue
      const color = opts.colorAt ? opts.colorAt(cx, cy) : rgba
      const i = (row * canvas.cols + col) * 4
      const a = 1 * opacity * (color[3] / 255)
      const da = (canvas.data[i + 3] as number) / 255
      const oa = a + da * (1 - a)
      if (oa <= 0) continue
      canvas.data[i] = (color[0] * a + (canvas.data[i] as number) * da * (1 - a)) / oa
      canvas.data[i + 1] = (color[1] * a + (canvas.data[i + 1] as number) * da * (1 - a)) / oa
      canvas.data[i + 2] = (color[2] * a + (canvas.data[i + 2] as number) * da * (1 - a)) / oa
      canvas.data[i + 3] = oa * 255
    }
  }
}

export function pointInPoly(pts: readonly { x: number; y: number }[], x: number, y: number): boolean {
  let inside = false
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
    const a = pts[i] as { x: number; y: number }
    const b = pts[j] as { x: number; y: number }
    if (a.y > y !== b.y > y && x < ((b.x - a.x) * (y - a.y)) / (b.y - a.y) + a.x) inside = !inside
  }
  return inside
}

export function cellToImage(canvas: CellCanvas, upscale = 1) {
  return { width: canvas.cols, height: canvas.rows, data: canvas.data, upscale }
}
