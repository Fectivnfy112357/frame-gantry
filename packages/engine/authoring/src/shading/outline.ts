/**
 * cel.outline —— 描边层。
 *
 * 宽度按「格」给（widthCells），由调用方乘回 design 单位：这是为了让描边在网格上永远是
 * 整数格宽，不会因为改 cell 或改分辨率时粗一下细一下。旧版按 design 单位给宽度，
 * 7 单位在 cell=4 上是 1.75 格，落到格子上就出现 1 格与 2 格交替。
 */
import type { Polygon } from '../geometry/path.ts'
import { offsetPolygon, offsetPolygonVar } from '../geometry/offset.ts'
import { FormError } from '../geometry/bezier.ts'

export interface OutlineSpec {
  /** 描边宽度（格数），必须 >= 1 的整数 */
  widthCells: number
  /** design-space 每格边长 */
  cell: number
  role: string
  join?: 'miter'
  miterLimit?: number
  /** 主光方向：给了就按「背光侧更重、受光侧更细」沿线变宽 */
  light?: [number, number]
  /** 变宽幅度 0..1，0 = 等宽（默认 1） */
  taper?: number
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
  const taper = spec.taper ?? 1
  if (!spec.light || taper <= 0) {
    return { polygon: offsetPolygon(polygon, width, spec.miterLimit ?? 3), role: spec.role, width }
  }
  // 逐顶点变宽：背光（外法线与光向相反）最重，受光最细，两端保持 >= 半格
  const [lx, ly] = spec.light
  const minW = Math.max(spec.cell * 0.5, width * (1 - 0.55 * taper))
  const maxW = width * (1 + 0.55 * taper)
  const poly = offsetPolygonVar(
    polygon,
    (_i, outward) => {
      const facing = outward.x * lx + outward.y * ly // +1 朝光，-1 背光
      const t = (1 - facing) / 2 // 1 = 背光
      return minW + (maxW - minW) * t
    },
    spec.miterLimit ?? 3
  )
  return { polygon: poly, role: spec.role, width }
}
