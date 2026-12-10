/**
 * 网点屏的「区域化」装配：ScreenDoc（一条屏 + 多个 region）→ applyScreens。
 *
 * 参考帧的「洋红底暗点 | 斜切 | 黑底亮点」是同一条网屏的两个 region：
 * 间距/角度/相位/点形相同，只有掩码、映射、底色、点色不同。上一轮这层拼装在 SDK 里，
 * 现在沉到 schema + engine，任何画面都能用同一条表达。
 */
import { applyScreens, type HalfPlaneMask, type HalftoneScreen, type ScreenResult } from './screen.ts'
import type { RasterImage } from './image.ts'
import { RasterError } from './image.ts'

export interface ScreenRegionDoc {
  id: string
  mask?: HalfPlaneMask
  ground: string
  ink: string
  radius?: { min: number; max: number }
  mapping?: 'ink' | 'area' | 'radius'
  polarity?: 'screen' | 'inverse'
  divider?: { width: number; color: string }
}

export interface ScreenDoc {
  kind: 'halftone'
  pitch: number
  angle?: number
  phase?: [number, number]
  dotShape?: 'round' | 'square'
  curve?: { gamma?: number; contrast?: number }
  regions: ScreenRegionDoc[]
}

/** 把 doc 的 region 展开成独立 screen：共享几何，各自掩码/颜色/映射。 */
export function expandScreenDoc(doc: ScreenDoc): HalftoneScreen[] {
  if (!Array.isArray(doc.regions) || doc.regions.length === 0) {
    throw new RasterError('E_SCREEN_REGIONS', 'screen needs at least one region')
  }
  return doc.regions.map((r) => ({
    id: r.id,
    pitch: doc.pitch,
    angle: doc.angle,
    phase: doc.phase,
    dotShape: doc.dotShape,
    curve: doc.curve,
    polarity: r.polarity ?? 'screen',
    mapping: r.mapping ?? 'area',
    radius: r.radius ?? { min: 0, max: 0.4 },
    ground: r.ground,
    ink: r.ink,
    mask: r.mask,
    divider: r.divider
  }))
}

export function applyScreenDoc(
  src: RasterImage,
  doc: ScreenDoc,
  resolve: (hexOrRole: string) => [number, number, number]
): ScreenResult {
  return applyScreens(src, expandScreenDoc(doc), resolve)
}
