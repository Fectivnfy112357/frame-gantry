import { compositeTiled, type MaterialLayer } from './material.ts'
import { bytesOf, RasterError, type RasterImage } from './image.ts'
import { grain } from './grain.ts'
import { halftone } from './halftone.ts'

interface Illustration {
  width: number
  height: number
  layers: readonly MaterialLayer[]
  quality?: 'standard' | 'adaptive' | 'fine'
  finish: 'cel' | 'comic' | 'print'
  water: boolean
}

export function renderIllustration(scene: Illustration): RasterImage {
  const { width, height, quality = 'standard' } = scene
  const max = quality === 'standard' ? 2048 : 4096
  if (width > max || height > max) throw new RasterError('E_RASTER_SIZE', 'illustration dimensions exceed ' + max)
  const { image } = compositeTiled({ width, height, layers: scene.layers, subsamples: 2 }, quality === 'adaptive')
  const dest = bytesOf(image)
  if (scene.water) {
    const source = dest.slice()
    for (let y = 0; y < height; y++) {
      const v = y / height
      for (let x = 0; x < width; x++) {
        const u = x / width,
          phase = 128 * v + Math.sin(29 * u + v * 15) * 1.6 + Math.sin(83 * u - 30 * v) * 0.46
        const depth = Math.min(1, Math.max(0, (v - 0.43) * 1.7 + 0.08 * Math.sin(phase)))
        const distance = Math.round(width * 0.0035 * depth * Math.sin(phase * 2))
        const i = (y * width + x) * 4,
          j = (y * width + Math.min(width - 1, Math.max(0, x + distance))) * 4
        const glow = depth * Math.max(0, Math.cos(phase)) ** 14 * 31 * (0.5 + 0.5 * Math.sin(u * 30 - v * 15))
        const amount = 0.72 * depth
        dest[i] = source[j]! * (1 - amount) + 137 * amount + glow
        dest[i + 1] = source[j + 1]! * (1 - amount) + 211 * amount + glow
        dest[i + 2] = source[j + 2]! * (1 - amount) + 237 * amount + glow
      }
    }
  }
  if (scene.finish === 'print') return grain(image, { amount: 0.13, seed: 73 })
  if (scene.finish === 'comic') {
    const dots = halftone(image, {
      pitch: Math.max(3, width / 166),
      angle: 45,
      polarity: 'inverse',
      mapping: 'ink',
      radius: { min: 0, max: 0.49 },
      ink: '#000000',
      paper: '#ffffff'
    })
    const mask = bytesOf(dots.image)
    for (let i = 0; i < dest.length; i += 4)
      if (!mask[i]) {
        dest[i] = dest[i]! * 0.56 + 8
        dest[i + 1] = dest[i + 1]! * 0.48
        dest[i + 2] = dest[i + 2]! * 0.55 + 12
      }
  }
  return image
}
