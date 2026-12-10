/**
 * cel.shade —— 按区域与虚拟光向分配档位。
 *
 * 区域的档位 = 基档 + bias。bias 可以显式给，也可以给 'auto'：
 * auto 用「区域质心相对部件质心的方向」与光向的点积做近似法线——这是 stand-in，
 * 不是真法线（真法线要高度场，本版没有）。这一点在交付回复里标成已知粗糙。
 */
import type { Vec2 } from '../geometry/vec.ts'
import { norm } from '../geometry/vec.ts'
import { measure } from '../geometry/measure.ts'
import type { Polygon } from '../geometry/path.ts'
import { FormError } from '../geometry/bezier.ts'
import type { RampRoll } from './ramp.ts'
import { clampLevel } from './ramp.ts'

export interface ShadeRegion {
  id: string
  polygon: Polygon
  /** 基档；缺省 = ramp 的基档 */
  baseLevel?: number
  /** 相对基档的偏移；'auto' 用虚拟光向推 */
  bias?: number | 'auto'
}

export interface ShadedRegion extends ShadeRegion {
  level: number
  reason: string
}

export interface ShadeInput {
  ramp: RampRoll
  regions: ShadeRegion[]
  /** 虚拟光向（design-space，通常左上 = [-0.6,-0.8]） */
  light: Vec2
  /** 部件整体质心；auto 判定的参照点 */
  center?: Vec2
}

export function celShade(input: ShadeInput): ShadedRegion[] {
  const { ramp, regions } = input
  if (!Array.isArray(regions) || regions.length === 0) {
    throw new FormError('E_CEL_SHADE', 'celShade needs at least one region')
  }
  const light = norm(input.light)
  return regions.map((region) => {
    const m = measure(region.polygon)
    const center = input.center ?? m.centroid
    const baseLevel = region.baseLevel ?? Math.floor(ramp.levels / 2)
    let bias: number
    let reason: string
    if (region.bias === 'auto') {
      const dir = norm({ x: m.centroid.x - center.x, y: m.centroid.y - center.y })
      const d = dir.x * light.x + dir.y * light.y
      bias = d > 0.35 ? 1 : d < -0.35 ? -1 : 0
      reason = 'auto: dot(normal≈,light)=' + d.toFixed(2)
    } else {
      bias = region.bias ?? 0
      reason = 'explicit bias ' + String(bias)
    }
    const { level, clamped } = clampLevel(ramp, baseLevel + bias)
    return { ...region, level, reason: reason + (clamped ? ' (clamped)' : '') }
  })
}
