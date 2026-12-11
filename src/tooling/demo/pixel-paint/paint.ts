import { formPath, type PathCmd } from '../../../../packages/engine/authoring/src/geometry/path.ts'
import { paletteRamp } from '../../../../packages/engine/authoring/src/shading/ramp.ts'
import { coverageMask } from '../../../../packages/engine/raster/src/polygon.ts'
import { parseHex } from '../../../../packages/engine/raster/src/color.ts'

interface Shine {
  at: number
  slope: number
  width: number
  strength: number
}

export interface Layer {
  path: PathCmd[]
  color: string | readonly [string, string, string]
  samples?: number
  outline?: string
  shine?: Shine
}

interface PixelArt {
  width: number
  height: number
  background: string
  layers: Layer[]
}

export function paintPixels({ width, height, background, layers }: PixelArt) {
  const pixels = new Uint8ClampedArray(width * height * 4)
  const bg = parseHex(background)
  for (let i = 0; i < pixels.length; i += 4) pixels.set([bg.r, bg.g, bg.b, 255], i)

  for (const layer of layers) {
    const shape = formPath({ cmds: layer.path, closed: true })
    const { coverage } = coverageMask(width, height, shape.points.map(({ x, y }) => [x, y]), { subsamples: 1 })
    const top = Math.min(...shape.points.map(({ y }) => y))
    const bottom = Math.max(...shape.points.map(({ y }) => y))
    const left = Math.min(...shape.points.map(({ x }) => x))
    const right = Math.max(...shape.points.map(({ x }) => x))
    const color = layer.color
    const tones = typeof color === 'string'
      ? [parseHex(color)]
      : paletteRamp({
        from: color[0], to: color[2], steps: 3, derivesFrom: 'demo.layer',
        bands: [{ axis: 'y', samples: layer.samples ?? 16,
          stops: [{ at: 0, color: color[0] }, { at: 0.5, color: color[1] }, { at: 1, color: color[2] }] }]
      }).bands[0].colors.map(parseHex)
    const outline = layer.outline ? parseHex(layer.outline) : undefined
    for (let y = 1; y < height - 1; y++) {
      for (let x = 1; x < width - 1; x++) {
        const i = y * width + x
        if (coverage[i] < 0.5) continue
        const edge = outline && [i - 1, i + 1, i - width, i + width].some((n) => coverage[n] < 0.5)
        const u = (x + 0.5 - left) / Math.max(1, right - left)
        const v = (y + 0.5 - top) / Math.max(1, bottom - top)
        const shine = layer.shine
        const band = shine ? Math.max(0, 1 - Math.abs(v - shine.at - shine.slope * (u - 0.5)) / shine.width) : 0
        const tone = Math.min(1, Math.max(0, (1 - v) * 0.76 + band * (shine?.strength ?? 0)))
        const { r, g, b } = edge ? outline : tones[Math.round(tone * (tones.length - 1))]
        pixels.set([r, g, b, 255], i * 4)
      }
    }
  }
  return { width, height, pixels }
}
