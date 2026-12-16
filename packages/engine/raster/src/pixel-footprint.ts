import { bytesOf, type RasterImage } from './image.ts'

function pixelStop(start: number, end: number, cell: number, limit: number): number {
  // A real overlap can remain even if addition rounds the end onto an integer pixel edge.
  const hasTail = Number.isInteger(end) && end - start < cell
  return Math.min(limit, Math.max(Math.floor(start) + 1, Math.ceil(end) + (hasTail ? 1 : 0)))
}

function overlap(start: number, end: number, cell: number, pixel: number): number {
  if (pixel <= start) return Math.min(cell, pixel + 1 - start)
  return Math.min(1, pixel === end ? cell - (pixel - start) : end - pixel)
}

/** Integrate a square against unit source pixels; outside the image contributes transparent area. */
export function pixelFootprint(img: RasterImage, x: number, y: number, cell: number, votes?: Map<number, number>) {
  const bytes = bytesOf(img)
  const right = x + cell
  const bottom = y + cell
  const xEnd = pixelStop(x, right, cell, img.width)
  const yEnd = pixelStop(y, bottom, cell, img.height)
  // Keep ordinary area arithmetic (especially equal color votes) on the original scale.
  // When cell area is subnormal or underflows, normalize the axes first instead.
  const normalizeAxes = cell * cell < 2 ** -1022
  const scale = normalizeAxes ? cell : 1
  let r = 0,
    g = 0,
    b = 0,
    alphaWeight = 0
  for (let py = Math.max(0, Math.floor(y)); py < yEnd; py++) {
    const h = overlap(y, bottom, cell, py) / scale
    for (let px = Math.max(0, Math.floor(x)); px < xEnd; px++) {
      const i = (py * img.width + px) * 4
      const alpha = bytes[i + 3]!
      if (alpha === 0) continue
      const w = overlap(x, right, cell, px) / scale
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
  const coverage = Math.min(1, normalizeAxes ? alphaWeight : alphaWeight / cell / cell)
  return { r, g, b, alphaWeight, coverage }
}
