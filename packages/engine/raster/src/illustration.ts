import { parseHex } from './color.ts'
import { compositeTiled, type MaterialLayer } from './material.ts'
import { bytesOf, RasterError, type RasterImage } from './image.ts'
import { grain } from './grain.ts'
import { halftone } from './halftone.ts'
import { coverageMask } from './polygon.ts'

interface Illustration {
  width: number
  height: number
  layers: readonly MaterialLayer[]
  marks?: readonly { x: number; y: number }[]
  markColor?: string
  background?: string
  depthContact?: number
  quality?: 'standard' | 'adaptive' | 'fine'
  finish: 'cel' | 'comic' | 'print'
  ripple?:
    | {
        mask: readonly (readonly [number, number])[]
        direction: readonly [number, number]
        strength: number
      }
    | undefined
}

export function renderIllustration(scene: Illustration): RasterImage {
  const { width, height, quality = 'standard' } = scene
  const max = quality === 'standard' ? 2048 : 4096
  if (width > max || height > max) throw new RasterError('E_RASTER_SIZE', 'illustration dimensions exceed ' + max)
  const { image } = compositeTiled(
    {
      width,
      height,
      layers: scene.layers,
      ...(scene.background !== undefined ? { background: scene.background } : {}),
      depthContact: scene.depthContact ?? 0,
      subsamples: 2
    },
    quality === 'adaptive'
  )
  const dest = bytesOf(image)
  if (scene.ripple) {
    const {
      mask,
      direction: [dx, dy],
      strength
    } = scene.ripple
    const length = Math.hypot(dx, dy)
    if (
      !Number.isFinite(length) ||
      length === 0 ||
      !Number.isFinite(strength) ||
      strength < 0 ||
      strength > 1 ||
      mask.some((point) => point.length !== 2 || !point.every(Number.isFinite))
    )
      throw new RasterError('E_RASTER_MATERIAL', 'invalid ripple mask, direction or strength')
    if (strength > 0) {
      const { coverage } = coverageMask(width, height, mask, { subsamples: 2 })
      const source = dest.slice()
      const amplitude = Math.min(width, height) * 0.03 * strength
      for (let y = 0; y < height; y++) {
        for (let x = 0; x < width; x++) {
          const pixel = y * width + x
          const amount = coverage[pixel]! * strength
          const i = pixel * 4
          if (!amount || !source[i + 3]) continue
          const along = (dx * x + dy * y) / length
          const across = (-dy * x + dx * y) / length
          const dist = Math.sin(across * 0.27 + Math.sin(along * 0.16)) * amplitude
          const sx = Math.min(width - 1, Math.max(0, Math.round(x + (dx / length) * dist)))
          const sy = Math.min(height - 1, Math.max(0, Math.round(y + (dy / length) * dist)))
          const j = (sy * width + sx) * 4
          // 只改变已有颜色；不借透明像素给边缘染色，不扩张轮廓。
          if (!source[j + 3]) continue
          for (let channel = 0; channel < 3; channel++)
            dest[i + channel] = source[i + channel]! * (1 - amount) + source[j + channel]! * amount
        }
      }
    }
  }
  const finished = scene.finish === 'print' ? grain(image, { amount: 0.13, seed: 73 }) : image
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
  // Foreground markers never participate in a base-image warp or finish.
  if (scene.marks?.length) {
    const output = bytesOf(finished)
    const { r, g, b, a } = parseHex(scene.markColor!)
    const pixel = [r, g, b, a]
    for (const { x, y } of scene.marks) {
      if (!Number.isInteger(x) || !Number.isInteger(y) || !(x >= 0 && x < width && y >= 0 && y < height))
        throw new RasterError('E_RASTER_MATERIAL', 'sample mark outside illustration canvas')
      output.set(pixel, (y * width + x) * 4)
    }
  }
  return finished
}
