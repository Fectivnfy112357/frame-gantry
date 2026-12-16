/**
 * raster.grid —— 采样网格，全部在 design-space 里算。
 *
 * 关键决定：网格在 design-space 定义，输出按整数倍放大。
 * 反例就是「按输出分辨率算 cell」：换分辨率必错位。
 */
import { RasterError, type Rect } from './image.ts'

export interface GridSpec {
  /** cell 边长（design-space 单位），必须 > 0 */
  cell: number
  /** 网格原点（design-space），必须是 cell 的整数倍才能「对齐」 */
  anchor: [number, number]
}

export interface GridCells {
  cell: number
  anchor: [number, number]
  cols: number
  rows: number
  /** 覆盖 rect 的网格区域（可能比 rect 大，取整到 cell 边界） */
  snapped: Rect
  /** rect 未被 cell 整除时剩下的余数（判据「网格对齐」的输入） */
  remainder: { x: number; y: number; w: number; h: number }
}

export function gridCells(grid: GridSpec, rect: Rect): GridCells {
  const { cell, anchor } = grid
  if (!Number.isFinite(cell) || cell <= 0)
    throw new RasterError('E_RASTER_GRID', 'cell must be finite and > 0, got ' + String(cell))
  if (!anchor.every((n) => Number.isFinite(n))) throw new RasterError('E_RASTER_GRID', 'anchor must be finite numbers')
  const x = gridAxis(rect.x, rect.w, cell, anchor[0])
  const y = gridAxis(rect.y, rect.h, cell, anchor[1])
  return {
    cell,
    anchor,
    cols: x.count,
    rows: y.count,
    snapped: { x: x.start, y: y.start, w: x.count * cell, h: y.count * cell },
    remainder: { x: rect.x - x.start, y: rect.y - y.start, w: mod(rect.w, cell), h: mod(rect.h, cell) }
  }
}

/** Each end is compared to the represented lattice, not a quotient rounded independently. */
function gridAxis(start: number, length: number, cell: number, anchor: number): { count: number; start: number } {
  const end = start + length
  if (!Number.isFinite(start) || !Number.isFinite(end) || length < 0 || (length > 0 && end === start))
    throw new RasterError('E_RASTER_GRID', 'rectangle bounds are not finite, ordered, and representable')
  const line = (i: number) => anchor + i * cell
  const lower = (coordinate: number): number => {
    // Division is only a hint. Check actual neighbouring lines to handle one-step
    // quotient rounding without absorbing genuine overlaps into an epsilon.
    let i = Math.floor((coordinate - anchor) / cell)
    if (line(i) > coordinate) i--
    else if (line(i + 1) <= coordinate) i++
    if (
      !Number.isSafeInteger(i) ||
      !Number.isSafeInteger(i + 1) ||
      !(line(i) <= coordinate && coordinate < line(i + 1))
    )
      throw new RasterError('E_RASTER_GRID', 'grid lines cannot be resolved around rectangle boundary')
    return i
  }
  const first = lower(start)
  const final = lower(end)
  const stop = final + (line(final) === end ? 0 : 1)
  const count = stop - first
  if (!Number.isSafeInteger(count) || !Number.isFinite(count * cell))
    throw new RasterError('E_RASTER_GRID', 'grid extent is not representable')
  return { count, start: line(first) }
}

function mod(a: number, m: number): number {
  const r = a % m
  return r < 0 ? r + m : r
}
