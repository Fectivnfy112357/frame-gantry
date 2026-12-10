/**
 * layout.frame —— 局部坐标系与「对齐到格」。
 *
 * 一个 Frame = 原点 + 单位：
 *   · 原点是包围盒左上角（design 坐标）；
 *   · 单位是**这个 frame 自己的宽/高**——所以 at(frame, 0.22, 0.55) 读作
 *     「脸宽 0.22、脸高 0.55 处」，与画布多大、网点多粗都无关。
 * 绝对尺度的输入（宽度、半径、描边粗细）走 resolveMeasure：可以按「头高」这类
 * 命名单位给，也可以直接按网点格数给（{cells: 2}），两条都不需要像素。
 */
import type { Vec2 } from '../geometry/vec.ts'
import type { Anchors } from './anchor.ts'

export interface Frame {
  id: string
  x: number
  y: number
  w: number
  h: number
}

export function canvasFrame(width: number, height: number): Frame {
  return { id: 'canvas', x: 0, y: 0, w: width, h: height }
}

export function frameOfAnchors(a: Anchors): Frame {
  const b = a.bbox
  return { id: a.id, x: b.x, y: b.y, w: b.w, h: b.h }
}

/** 坐标系里的归一化位置 → design 坐标。u/v 允许越界（0..1 之外 = 出框），便于画溢出部件。 */
export function at(f: Frame, u: number, v: number): Vec2 {
  if (!Number.isFinite(u) || !Number.isFinite(v)) {
    throw new Error('E_FRAME_UV: frame "' + f.id + '" got non-finite (u,v) = (' + String(u) + ',' + String(v) + ')')
  }
  return { x: f.x + u * f.w, y: f.y + v * f.h }
}

export interface Pt {
  frame: string
  u: number
  v: number
}

/**
 * 尺寸输入：三种写法，都不含像素。
 *   { unit: 'head', k: 0.08 }           命名单位（头高）× 系数
 *   { of: 'head', dim: 'h', k: 0.08 }   直接引用某部件的宽/高
 *   { cells: 2 }                        以**网点格数**给（对齐到格）
 */
export type MeasureSpec = { unit: string; k: number } | { of: string; dim: 'w' | 'h'; k: number } | { cells: number }

export interface UnitDef {
  of: string
  dim: 'w' | 'h'
}

export interface MeasureContext {
  frames: Map<string, Frame>
  units: Record<string, UnitDef>
  cell: number
  /** 是否把解出的长度对齐到格（默认否；sketch 默认开） */
  snap?: boolean
}

export function resolveMeasure(spec: MeasureSpec, ctx: MeasureContext): number {
  if (spec && typeof spec === 'object' && 'cells' in spec) {
    const n = (spec as { cells: number }).cells
    if (!(n > 0)) throw new Error('E_MEASURE_CELLS: cells must be > 0, got ' + String(n))
    return n * ctx.cell
  }
  if (spec && typeof spec === 'object' && 'unit' in spec) {
    const s = spec as { unit: string; k: number }
    const def = ctx.units[s.unit]
    if (!def) throw new Error('E_MEASURE_UNIT: unknown unit "' + s.unit + '"')
    const f = ctx.frames.get(def.of)
    if (!f) throw new Error('E_MEASURE_UNIT: unit "' + s.unit + '" refers to part "' + def.of + '" which is not declared yet')
    return snapIf(ctx, (def.dim === 'w' ? f.w : f.h) * s.k)
  }
  const s = spec as { of: string; dim: 'w' | 'h'; k: number }
  const f = ctx.frames.get(s.of)
  if (!f) throw new Error('E_MEASURE_OF: "' + s.of + '" is not a declared part (sizes may only refer to parts declared earlier)')
  return snapIf(ctx, (s.dim === 'w' ? f.w : f.h) * s.k)
}

/**
 * 只对 >= 1.5 格的长度对齐到格。更小的尺寸保持原样：
 * 把它们圆到 1 格等于「把最小尺度问题藏起来」，而诊断要看的正是那个原始值。
 */
function snapIf(ctx: MeasureContext, n: number): number {
  if (ctx.snap === false || !(ctx.cell > 0)) return n
  return n >= ctx.cell * 1.5 ? snapLength(n, ctx.cell) : n
}

/** 诊断里回显用：把尺寸写成作者给的样子，而不是换算后的像素。 */
export function measureLabel(spec: MeasureSpec): string {
  if ('cells' in spec) return spec.cells + ' 格'
  if ('unit' in spec) return spec.k + ' × ' + spec.unit
  return spec.k + ' × ' + spec.of + '.' + spec.dim
}

/** 对齐到格：长度取整到格，点是格心。 */
export function snapLength(n: number, cell: number): number {
  if (!(cell > 0)) return n
  return Math.max(cell, Math.round(n / cell) * cell)
}

export function snapPoint(p: Vec2, cell: number): Vec2 {
  if (!(cell > 0)) return p
  return { x: (Math.floor(p.x / cell) + 0.5) * cell, y: (Math.floor(p.y / cell) + 0.5) * cell }
}

export function lenToCells(n: number, cell: number): number {
  return cell > 0 ? n / cell : 0
}
