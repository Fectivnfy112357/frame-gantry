/**
 * 按「采样网格」直接栅格化（取代「design 分辨率抗锯齿合成 → 再按格投票」的两段式）。
 *
 * 为什么这是架构修正而不是优化：设计文档 §3.1.3 写的是「网格在 design-space 定义」，
 * 网格就是采样网格；旧实现把 design 分辨率当采样分辨率、再把网格当缩小滤镜，
 * 于是每个格子要在一个已经混过色的 4×4 像素块里投票——描边宽度、边界归属全看相位。
 *
 * 现在每个格子直接按子扫描线算覆盖率，覆盖率达到阈值就落色（默认 0.5），
 * 于是：边界归属由几何决定、没有第三种混色、1 格细线不会被投票吃掉。
 *
 * 扫描线本身不再自写：交给 @thi.ng/rasterize 的 fillPoly（它按 Darel Rex Finley 的
 * polygon fill 走整数扫描线）。本文件只做两件事——把格子包围盒放大成 s×s 的采样网格、
 * 把采样结果按格数成覆盖率。fillPoly 是二进制填充（没有覆盖值），所以抗锯齿仍然靠
 * s×s 超采样，和旧实现的差别在「水平方向也从精确重叠改成了 s 等分点采样」。
 */
import { fillPoly } from '@thi.ng/rasterize'
import type { Polygon } from '../geometry/path.ts'
import { FormError } from '../geometry/bezier.ts'

/**
 * fillPoly 只认 IGrid2D；这里给它一张 Uint8 采样网格。
 * 只实现 fillPoly 用到的两个成员（size / setAtUnsafe）——这是库要求的宿主接口，
 * 不是第二套光栅器：扫线、交点排序、奇偶配对全在库里。
 */
interface SampleGrid {
  size: [number, number]
  data: Uint8Array
  setAtUnsafe(x: number, y: number, v: number): void
}

function makeSampleGrid(width: number, height: number): SampleGrid {
  const data = new Uint8Array(width * height)
  return {
    size: [width, height],
    data,
    setAtUnsafe(x, y, v) {
      data[y * width + x] = v
    }
  }
}

export interface CellCanvas {
  cols: number
  rows: number
  /** 每格对应 design-space 的边长（必须 > 0 且整除画布） */
  cell: number
  /** 网格原点（design-space） */
  anchor: [number, number]
  data: Uint8ClampedArray
  /** 可选的第二色通道（格内渐变的另一端）；长度同 data */
  alt?: Uint8ClampedArray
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
  /**
   * 归属回读：给了就把「这一格最后被哪个 id 画上」写进去（诊断用，不参与成像）。
   * 写在**真正落色的那一行**里，所以归属与成像用的是同一次判定，不存在第二份实现。
   */
  ownerMap?: Int32Array
  ownerId?: number
  /** 第二色（格内渐变的另一端）；给了就写进 canvas.alt */
  altColor?: readonly [number, number, number, number]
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
  if (c1 < c0 || r1 < r0) return cov
  // 采样网格：每格 s×s 个采样点，坐标原点挪到包围盒左上格，单位 = 设计空间 × s/cell
  const gw = (c1 - c0 + 1) * s
  const gh = (r1 - r0 + 1) * s
  const ox = ax + c0 * cell
  const oy = ay + r0 * cell
  const k = s / cell
  const local: number[][] = pts.map((p) => [(p.x - ox) * k, (p.y - oy) * k])
  const grid = makeSampleGrid(gw, gh)
  // 库只认 IGrid2D 的完整形状；这里给它我们那张最小网格（见 makeSampleGrid 注释）
  fillPoly(grid as unknown as Parameters<typeof fillPoly>[0], local, 1)
  const per = s * s
  for (let row = r0; row <= r1; row++) {
    const gy = (row - r0) * s
    for (let col = c0; col <= c1; col++) {
      const gx = (col - c0) * s
      let hits = 0
      for (let yy = 0; yy < s; yy++) {
        const base = (gy + yy) * gw + gx
        for (let xx = 0; xx < s; xx++) hits += grid.data[base + xx] as number
      }
      cov[row * canvas.cols + col] = hits / per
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
      if (opts.ownerMap && opts.ownerId !== undefined) opts.ownerMap[row * canvas.cols + col] = opts.ownerId
      if (opts.altColor && canvas.alt) {
        canvas.alt[i] = opts.altColor[0]
        canvas.alt[i + 1] = opts.altColor[1]
        canvas.alt[i + 2] = opts.altColor[2]
        canvas.alt[i + 3] = 255
      }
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

/** 一个部件在网点格上的占位掩码（含格子包围盒，用于快速排除不相交的对）。 */
export interface CellMask {
  cols: number
  rows: number
  on: Uint8Array
  area: number
  bbox: { c0: number; r0: number; c1: number; r1: number }
}

/**
 * 覆盖率 → 0/1 掩码。**「某件在网点上占了哪些格」只有这一处判定**：
 * 音调角色的邻接关系与诊断的遮挡/邻接判据都吃它，避免两套格子归属。
 */
export function cellMask(poly: Polygon, canvas: CellCanvas, threshold = 0.5): CellMask {
  const cov = coverageOf(poly, canvas, 2)
  const on = new Uint8Array(cov.length)
  let area = 0
  let c0 = Infinity
  let r0 = Infinity
  let c1 = -Infinity
  let r1 = -Infinity
  for (let row = 0; row < canvas.rows; row++) {
    for (let col = 0; col < canvas.cols; col++) {
      const i = row * canvas.cols + col
      if ((cov[i] as number) < threshold) continue
      on[i] = 1
      area++
      if (col < c0) c0 = col
      if (col > c1) c1 = col
      if (row < r0) r0 = row
      if (row > r1) r1 = row
    }
  }
  return {
    cols: canvas.cols,
    rows: canvas.rows,
    on,
    area,
    bbox: Number.isFinite(c0) ? { c0, r0, c1, r1 } : { c0: 0, r0: 0, c1: -1, r1: -1 }
  }
}

/** 两件在网点上相接（8 邻域）或同格重叠。先比格子包围盒，再逐格。 */
export function masksTouch(a: CellMask, b: CellMask): boolean {
  if (a.area === 0 || b.area === 0) return false
  if (a.bbox.c1 + 1 < b.bbox.c0 || b.bbox.c1 + 1 < a.bbox.c0) return false
  if (a.bbox.r1 + 1 < b.bbox.r0 || b.bbox.r1 + 1 < a.bbox.r0) return false
  const [small, big] = a.area <= b.area ? [a, b] : [b, a]
  const c0 = Math.max(0, small.bbox.c0)
  const c1 = Math.min(small.cols - 1, small.bbox.c1)
  const r0 = Math.max(0, small.bbox.r0)
  const r1 = Math.min(small.rows - 1, small.bbox.r1)
  for (let y = r0; y <= r1; y++) {
    for (let x = c0; x <= c1; x++) {
      if (small.on[y * small.cols + x] !== 1) continue
      for (let dy = -1; dy <= 1; dy++) {
        const yy = y + dy
        if (yy < 0 || yy >= big.rows) continue
        for (let dx = -1; dx <= 1; dx++) {
          const xx = x + dx
          if (xx < 0 || xx >= big.cols) continue
          if (big.on[yy * big.cols + xx] === 1) return true
        }
      }
    }
  }
  return false
}

export function cellToImage(canvas: CellCanvas, upscale = 1) {
  return { width: canvas.cols, height: canvas.rows, data: canvas.data, upscale }
}
