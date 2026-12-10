/**
 * cel.outline —— 描边层（外扩 + 线宽一致 + join 规则）。
 *
 * 线宽用 design-space 单位给，外扩由 form.offset 做。本版只支持 miter（其余 join 未实现，报错不静默）。
 */
import type { Polygon } from '../geometry/path.ts'
import { offsetPolygon } from '../geometry/offset.ts'
import { FormError } from '../geometry/bezier.ts'

export interface OutlineSpec {
  width: number
  role: string
  join?: 'miter'
}

export function celOutline(polygon: Polygon, spec: OutlineSpec): { polygon: Polygon; role: string } {
  if (!(spec.width > 0)) throw new FormError('E_CEL_OUTLINE', 'outline width must be > 0, got ' + String(spec.width))
  if (spec.join && spec.join !== 'miter') {
    throw new FormError('E_CEL_OUTLINE', 'only join="miter" is implemented in this build, got "' + spec.join + '"')
  }
  return { polygon: offsetPolygon(polygon, spec.width, 2.5), role: spec.role }
}
