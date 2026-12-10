/**
 * raster.grid —— 采样网格，全部在 design-space 里算。
 *
 * 关键决定（设计文档 §3.1.3）：网格在 design-space 定义，输出按整数倍放大。
 * 反例就是今天按输出分辨率算 cell：换分辨率必错位。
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
  if (!(cell > 0)) throw new RasterError('E_RASTER_GRID', 'cell must be > 0, got ' + String(cell))
  if (!anchor.every((n) => Number.isFinite(n))) throw new RasterError('E_RASTER_GRID', 'anchor must be finite numbers')
  const x0 = Math.floor((rect.x - anchor[0]) / cell) * cell + anchor[0]
  const y0 = Math.floor((rect.y - anchor[1]) / cell) * cell + anchor[1]
  const w = Math.ceil((rect.x + rect.w - x0) / cell) * cell
  const h = Math.ceil((rect.y + rect.h - y0) / cell) * cell
  return {
    cell,
    anchor,
    cols: Math.round(w / cell),
    rows: Math.round(h / cell),
    snapped: { x: x0, y: y0, w, h },
    remainder: {
      x: mod(rect.x - anchor[0], cell),
      y: mod(rect.y - anchor[1], cell),
      w: mod(rect.w, cell),
      h: mod(rect.h, cell)
    }
  }
}

function mod(a: number, m: number): number {
  const r = a % m
  return r < 0 ? r + m : r
}
