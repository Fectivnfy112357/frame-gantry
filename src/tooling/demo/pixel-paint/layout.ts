import { pixelShapes } from './shapes.ts'
import type { ColorAdjustment, Part } from './drawing.ts'

type Horizontal = NonNullable<Part['at']>[0]
type Vertical = NonNullable<Part['at']>[1]
const fits = {
  tiny: .065, small: .15, compact: .25, medium: .36, broad: .49, large: .65, wide: .80, full: .97
} as const
type Fit = keyof typeof fits

export type SketchPart = Omit<Part, 'at' | 'size' | 'offset' | 'surface' | 'materialDetails' | 'materialPose' | 'coverageSamples' | 'tint' | 'outlineStrength' | 'contour'> & {
  dock?: { horizontal: Horizontal; vertical: Vertical }
  fit: { across: Fit; down: Fit }
}

export interface Sketch {
  cells: number
  pitch: number
  parts: SketchPart[]
}

export interface Calibration {
  parts: Record<string, Partial<Omit<Part, 'id' | 'size' | 'offset' | 'shape'>> & {
    sizeDelta?: [number, number]
    nudge?: [number, number]
    shapeDelta?: Record<string, number>
  }>
  colorAdjustment: ColorAdjustment
}

export const pixelTools = {
  ...pixelShapes,
  dock: (horizontal: Horizontal, vertical: Vertical) => ({ horizontal, vertical }),
  fit: (across: Fit, down = across) => ({ across, down })
}

export function compileSketch(sketch: Sketch, calibration?: Calibration) {
  const parts: Part[] = sketch.parts.map(({ fit, dock, ...part }) => {
    const { sizeDelta = [0, 0], nudge = [0, 0], shapeDelta, ...finish } = calibration?.parts[part.id] ?? {}
    const shape = typeof part.shape !== 'string' && shapeDelta
      ? {
          ...part.shape,
          spec: Object.fromEntries(Object.entries(part.shape.spec)
            .map(([key, value]) => [key, value + (shapeDelta[key] ?? 0)]))
        } as Part['shape']
      : part.shape
    return {
      ...part,
      ...finish,
      shape,
      at: dock && [dock.horizontal, dock.vertical],
      size: [fits[fit.across] + sizeDelta[0], fits[fit.down] + sizeDelta[1]],
      offset: nudge
    }
  })
  return { ...sketch, parts, colorAdjustment: calibration?.colorAdjustment }
}

export function calibrateSketch(sketch: Sketch, result: { parts: Part[]; colorAdjustment?: ColorAdjustment }): Calibration {
  const base = compileSketch(sketch)
  const parts = Object.fromEntries(result.parts.map((part, index) => {
    const original = base.parts[index]
    const shapeDelta = typeof part.shape === 'string' || typeof original.shape === 'string' ? undefined : Object.fromEntries(
      Object.entries(part.shape.spec).flatMap(([key, value]) => {
        const old = original.shape.spec[key]
        return value === old ? [] : [[key, value - old]]
      })
    )
    const { tint, outlineStrength, surface, contour, materialDetails, materialPose, coverageSamples } = part
    return [part.id, {
      sizeDelta: [part.size[0] - original.size[0], part.size[1] - original.size[1]],
      nudge: part.offset,
      ...(part.lighting !== original.lighting ? { lighting: part.lighting } : {}),
      ...(part.shine !== original.shine ? { shine: part.shine } : {}),
      ...(shapeDelta && Object.keys(shapeDelta).length ? { shapeDelta } : {}),
      ...(tint ? { tint } : {}),
      ...(outlineStrength !== undefined ? { outlineStrength } : {}),
      ...(surface ? { surface } : {}),
      ...(contour ? { contour } : {}),
      ...(materialDetails?.length ? { materialDetails } : {}),
      ...(materialPose ? { materialPose } : {}),
      ...(coverageSamples ? { coverageSamples } : {})
    }]
  }))
  return { parts, colorAdjustment: result.colorAdjustment ?? {} }
}
