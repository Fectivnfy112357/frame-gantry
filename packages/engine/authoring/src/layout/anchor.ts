/**
 * layout.anchor —— 命名锚点：从**已有形状**自动导出，作者不再算极值坐标。
 *
 * 导出的是顶点上的真实极值（最左/最右/最高/最低顶点），不是包围盒角点：
 * 「下巴」必须落在下颌那条曲线上；用包围盒左下角会偏出脸外一整个圆角。
 *
 * 这一族只做「从几何里读出名字 → 点」，不做坐标系、不做落位；坐标系在 frame.ts。
 */
import type { Polygon } from '../geometry/path.ts'
import { measure } from '../geometry/measure.ts'
import type { Vec2 } from '../geometry/vec.ts'

export const ANCHOR_NAMES = [
  'left',
  'right',
  'top',
  'bottom',
  'center',
  'topLeft',
  'topRight',
  'bottomLeft',
  'bottomRight',
  'crown',
  'chin'
] as const

export type AnchorName = (typeof ANCHOR_NAMES)[number]

export interface Anchors {
  id: string
  bbox: { x: number; y: number; w: number; h: number }
  centroid: Vec2
  /** 顶点上的极值（crown = 最高顶点，chin = 最低顶点） */
  extremes: { left: Vec2; right: Vec2; top: Vec2; bottom: Vec2 }
}

/** 从多边形导出锚点。空/退化多边形报 E_ANCHOR_DEGENERATE。 */
export function deriveAnchors(id: string, poly: Polygon): Anchors {
  const pts = poly.points
  if (!Array.isArray(pts) || pts.length < 3) {
    throw new Error('E_ANCHOR_DEGENERATE: part "' + id + '" has fewer than 3 points, cannot derive anchors')
  }
  const m = measure(poly)
  let left = pts[0] as Vec2
  let right = pts[0] as Vec2
  let top = pts[0] as Vec2
  let bottom = pts[0] as Vec2
  for (const p of pts) {
    if (p.x < left.x) left = p
    if (p.x > right.x) right = p
    if (p.y < top.y) top = p
    if (p.y > bottom.y) bottom = p
  }
  return { id, bbox: m.bbox, centroid: m.centroid, extremes: { left, right, top, bottom } }
}

/** 锚点名 → 点。left/right/top/bottom 取顶点极值，其余由极值与中心组合。 */
export function anchorOf(a: Anchors, name: AnchorName): Vec2 {
  const { bbox } = a
  const e = a.extremes
  switch (name) {
    case 'left':
      return e.left
    case 'right':
      return e.right
    case 'top':
    case 'crown':
      return e.top
    case 'bottom':
    case 'chin':
      return e.bottom
    case 'center':
      return a.centroid
    case 'topLeft':
      return { x: bbox.x, y: bbox.y }
    case 'topRight':
      return { x: bbox.x + bbox.w, y: bbox.y }
    case 'bottomLeft':
      return { x: bbox.x, y: bbox.y + bbox.h }
    case 'bottomRight':
      return { x: bbox.x + bbox.w, y: bbox.y + bbox.h }
    default:
      throw new Error('E_ANCHOR_NAME: unknown anchor "' + String(name) + '"')
  }
}

/** 包围盒在网点尺度下的尺寸（格）：诊断与最小特征判据共用这一处。 */
export function cellsOf(bbox: { w: number; h: number }, pitch: number): { w: number; h: number; min: number } {
  if (!(pitch > 0)) throw new Error('E_ANCHOR_PITCH: pitch must be > 0')
  const w = bbox.w / pitch
  const h = bbox.h / pitch
  return { w, h, min: Math.min(w, h) }
}
