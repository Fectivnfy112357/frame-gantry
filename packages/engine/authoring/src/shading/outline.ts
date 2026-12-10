/**
 * cel.outline —— 描边层。
 *
 * 宽度按「格」给（widthCells），由调用方乘回 design 单位：这是为了让描边在网格上永远是
 * 整数格宽，不会因为改 cell 或改分辨率时粗一下细一下。旧版按 design 单位给宽度，
 * 7 单位在 cell=4 上是 1.75 格，落到格子上就出现 1 格与 2 格交替。
 */
import type { Polygon } from '../geometry/path.ts'
import { offsetPolygon } from '../geometry/offset.ts'
import { FormError } from '../geometry/bezier.ts'

export interface OutlineSpec {
  /** 描边宽度（格数），必须 >= 1 的整数 */
  widthCells: number
  /** design-space 每格边长 */
  cell: number
  role: string
  join?: 'miter'
  miterLimit?: number
}

export function celOutline(polygon: Polygon, spec: OutlineSpec): { polygon: Polygon; role: string; width: number } {
  if (!Number.isInteger(spec.widthCells) || spec.widthCells < 1) {
    throw new FormError('E_CEL_OUTLINE', 'widthCells must be an integer >= 1, got ' + String(spec.widthCells))
  }
  if (!(spec.cell > 0)) throw new FormError('E_CEL_OUTLINE', 'cell must be > 0, got ' + String(spec.cell))
  if (spec.join && spec.join !== 'miter') {
    throw new FormError('E_CEL_OUTLINE', 'only join="miter" is implemented in this build, got "' + spec.join + '"')
  }
  const width = spec.widthCells * spec.cell
  return { polygon: offsetPolygon(polygon, width, spec.miterLimit ?? 3), role: spec.role, width }
}
