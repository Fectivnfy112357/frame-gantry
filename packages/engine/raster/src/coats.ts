import { parseHex } from './color.ts'
import { RasterError } from './image.ts'
import type { prepareRelief } from './relief.ts'

type Sample = ReturnType<NonNullable<ReturnType<typeof prepareRelief>>>
type Wave = { along?: number; across?: number; phase?: number; bow?: number; weight?: number }

function modulation(raw: readonly Wave[] | undefined) {
  if (raw === undefined) return undefined
  if (!Array.isArray(raw) || !raw.length || raw.length > 6)
    throw new RasterError('E_RASTER_MATERIAL', 'expected 1–6 local waves')
  let total = 0
  const terms = raw.map((term: Wave) => {
    if (!term || typeof term !== 'object') throw new RasterError('E_RASTER_MATERIAL', 'invalid wave')
    const { along = 0, across = 0, phase = 0, bow = 0, weight = 1 } = term
    if (
      ![along, across, bow, phase, weight].every(Number.isFinite) ||
      (!along && !across) ||
      Math.abs(along) > 128 ||
      Math.abs(across) > 128 ||
      Math.abs(bow) > 16 ||
      Math.abs(phase) > 360 ||
      weight <= 0 ||
      weight > 1
    )
      throw new RasterError('E_RASTER_MATERIAL', 'invalid local wave inputs')
    total += weight
    return { along, across: across / 2, phase: phase / 360, bow, weight }
  })
  return (s: Sample, inverseY?: readonly [number, number]) => {
    let sum = 0
    for (const t of terms) {
      const du = t.along + 4 * t.bow * (1 - 2 * s.u)
      const dx = du * s.ux + t.across * s.vx,
        dy = du * s.uy + t.across * s.vy
      // 对每个尺度单独估算屏幕频率，2–4 像素间平滑退到周期均值。
      const freq = Math.hypot(dx + dy * (inverseY?.[0] ?? 0), dy * (inverseY?.[1] ?? 1))
      if (freq >= 0.5) continue
      const fade = Math.min(1, 2 - 4 * freq)
      const phase = t.along * s.u + t.across * (s.v + 1) + 4 * t.bow * s.u * (1 - s.u) + t.phase
      sum += t.weight * fade * fade * (3 - 2 * fade) * Math.cos(2 * Math.PI * phase)
    }
    return 0.5 + (0.5 * sum) / total
  }
}

export interface Coat {
  waves?: readonly Wave[]
  color: string
  blend?: 'mix' | 'multiply' | 'screen'
  opacity?: number
  along?: readonly number[]
  across?: readonly number[]
}

function curve(values?: readonly number[]) {
  if (values === undefined) return () => 1
  if (
    !Array.isArray(values) ||
    values.length < 2 ||
    values.length > 8 ||
    values.some((n) => !Number.isFinite(n) || n < 0 || n > 1)
  )
    throw new RasterError('E_RASTER_MATERIAL', 'invalid local coat curve')
  return (t: number) => {
    const x = t * (values.length - 1),
      i = Math.min(Math.floor(x), values.length - 2)
    return values[i]! + (values[i + 1]! - values[i]!) * (x - i)
  }
}

// 每个覆盖样本在照明前依次混色。涂层自身的 alpha 只调制混色权重。
export function prepareCoats(coats: readonly Coat[]) {
  if (!Array.isArray(coats) || coats.length < 1 || coats.length > 6)
    throw new RasterError('E_RASTER_MATERIAL', 'expected 1–6 coats')
  const layers = coats.map((coat: Coat) => {
    if (!coat) throw new RasterError('E_RASTER_MATERIAL', 'missing coat')
    const { blend = 'mix', opacity = 1 } = coat
    if (!['mix', 'multiply', 'screen'].includes(blend) || !Number.isFinite(opacity) || opacity < 0 || opacity > 1)
      throw new RasterError('E_RASTER_MATERIAL', 'invalid coat blend or opacity')
    const { r, g, b, a } = parseHex(coat.color)
    return {
      color: [r, g, b],
      modulate: modulation(coat.waves),
      blend,
      opacity: (opacity * a) / 255,
      along: curve(coat.along),
      across: curve(coat.across)
    }
  })
  return (rgb: Float64Array, sample: Sample, inverseY?: readonly [number, number]) => {
    for (const layer of layers) {
      const w =
        layer.opacity *
        layer.along(sample.u) *
        layer.across((sample.v + 1) / 2) *
        (layer.modulate?.(sample, inverseY) ?? 1)
      if (!w) continue
      for (let c = 0; c < 3; c++) {
        const base = rgb[c]!,
          tint = layer.color[c]!
        const target =
          layer.blend === 'mix'
            ? tint
            : layer.blend === 'multiply'
              ? (base * tint) / 255
              : base + ((255 - base) * tint) / 255
        rgb[c] = base + w * (target - base)
      }
    }
  }
}
