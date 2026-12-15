import { parseHex } from './color.ts'
import { RasterError } from './image.ts'

export interface Coat {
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
      blend,
      opacity: (opacity * a) / 255,
      along: curve(coat.along),
      across: curve(coat.across)
    }
  })
  return (rgb: Float64Array, u: number, v: number) => {
    for (const layer of layers) {
      const w = layer.opacity * layer.along(u) * layer.across((v + 1) / 2)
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
