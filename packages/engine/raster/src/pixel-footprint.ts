import { bytesOf, type RasterImage } from './image.ts'

/** Integrate a square against unit source pixels; outside the image contributes transparent area. */
export function pixelFootprint(img: RasterImage, x: number, y: number, cell: number, votes?: Map<number, number>) {
  const bytes = bytesOf(img)
  const right = x + cell
  const bottom = y + cell
  const xEnd = Math.min(img.width, Math.ceil(right))
  const yEnd = Math.min(img.height, Math.ceil(bottom))
  let r = 0,
    g = 0,
    b = 0,
    alphaWeight = 0
  for (let py = Math.max(0, Math.floor(y)); py < yEnd; py++) {
    const h = (Math.min(bottom, py + 1) - Math.max(y, py)) / cell
    for (let px = Math.max(0, Math.floor(x)); px < xEnd; px++) {
      const i = (py * img.width + px) * 4
      const alpha = bytes[i + 3]!
      if (alpha === 0) continue
      const w = (Math.min(right, px + 1) - Math.max(x, px)) / cell
      // Normalize each overlap before multiplying; the absolute cell area may underflow.
      const weight = (alpha / 255) * w * h
      const red = bytes[i]!,
        green = bytes[i + 1]!,
        blue = bytes[i + 2]!
      r += red * weight
      g += green * weight
      b += blue * weight
      alphaWeight += weight
      if (votes && weight > 0) {
        const key = (red << 16) | (green << 8) | blue
        votes.set(key, (votes.get(key) ?? 0) + weight)
      }
    }
  }
  const coverage = Math.min(1, alphaWeight)
  return { r, g, b, alphaWeight, coverage }
}
