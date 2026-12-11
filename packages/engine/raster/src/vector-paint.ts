import { RasterError } from './image.ts'
import type { VectorBounds } from './vector-path.ts'

export type VectorPaint =
  | { color: string }
  | {
      kind: 'linear' | 'radial'
      dimensions: readonly number[]
      stops: ReadonlyArray<readonly [number, string]>
    }

export function vectorPaint(ctx: CanvasRenderingContext2D, path: Path2D, bounds: VectorBounds, paint: VectorPaint) {
  if ('color' in paint) {
    ctx.fillStyle = paint.color
    ctx.fill(path)
    return
  }
  if (bounds.width === 0 || bounds.height === 0) return
  const [x1, y1, x2, y2] = paint.dimensions
  let gradient: CanvasGradient
  let fill = path
  ctx.save()
  if (paint.kind === 'linear') {
    const fromX = bounds.x + x1! * bounds.width
    const fromY = bounds.y + y1! * bounds.height
    const ux = x2! - x1!
    const uy = y2! - y1!
    const dx = ux / bounds.width
    const dy = uy / bounds.height
    const length = (ux * ux + uy * uy) / (dx * dx + dy * dy)
    if (!Number.isFinite(length)) {
      ctx.fillStyle = paint.stops.at(-1)![1]
      ctx.fill(path)
      ctx.restore()
      return
    }
    gradient = ctx.createLinearGradient(fromX, fromY, fromX + dx * length, fromY + dy * length)
  } else {
    ctx.translate(bounds.x, bounds.y)
    ctx.scale(bounds.width, bounds.height)
    const word = new DOMMatrix([
      1 / bounds.width,
      0,
      0,
      1 / bounds.height,
      -bounds.x / bounds.width,
      -bounds.y / bounds.height
    ])
    fill = new Path2D()
    fill.addPath(path, word)
    gradient = ctx.createRadialGradient(x1!, y1!, 0, x1!, y1!, x2!)
  }
  for (const [offset, color] of paint.stops) gradient.addColorStop(offset, color)
  ctx.fillStyle = gradient
  ctx.fill(fill)
  ctx.restore()
}

export function vectorColorWithOpacity(color: string, opacity: number): string {
  if (opacity === 1) return color
  if (!/^#[0-9a-f]{6}$/i.test(color)) throw new RasterError('E_RASTER_VECTOR_COLOR', 'alpha expects six-digit RGB')
  return (
    color +
    Math.round(255 * opacity)
      .toString(16)
      .padStart(2, '0')
  )
}
