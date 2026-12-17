import { basis, type Point } from './brush.ts'
import { subjectLayout } from './perspective.ts'
import type { PartInstance } from './part-pattern.ts'
import type { SurfacePart } from './part-surface.ts'
import { fail } from '../errors.ts'
import { projectedOutlineCache } from './projected-outline.ts'

type Part = PartInstance | SurfacePart
const cacheFittedContour = projectedOutlineCache()

// 构图只读已解出的投影轮廓。等比变换同时作用于屏幕和局部材质空间，逆投影的导数不变。
export function fitParts(
  parts: Part[],
  width: number,
  height: number,
  padding: unknown,
  alignment: unknown,
  reuseOutline = cacheFittedContour
) {
  if (padding === undefined && alignment === undefined) return parts
  if (typeof padding !== 'number' || !(padding >= 0 && padding <= 0.45))
    fail('E_AUTHORING_PART_PATTERN', '/slots/fitPadding', 'expected margin in [0,0.45]')
  if (alignment !== undefined && alignment !== 'left' && alignment !== 'right' && alignment !== 'center')
    fail('E_AUTHORING_PART_PATTERN', '/slots/fitAlignment', 'expected left, center or right')
  if (!parts.length) return parts
  let left = Infinity,
    top = Infinity,
    right = -Infinity,
    bottom = -Infinity
  for (const part of parts) {
    for (const contour of part.contours) {
      if (contour.role === 'band') continue
      for (const [x, y] of contour.points) {
        left = Math.min(left, x)
        right = Math.max(right, x)
        top = Math.min(top, y)
        bottom = Math.max(bottom, y)
      }
    }
  }
  const span = right - left,
    depth = bottom - top
  const margin = padding * Math.min(width, height),
    inner = width - 2 * margin
  const scale = Math.min(inner / span, (height - 2 * margin) / depth)
  if (!(scale > 0 && Number.isFinite(scale)))
    fail('E_AUTHORING_PART_PATTERN', '/slots/fitPadding', 'degenerate part bounds')
  const x0 = margin + subjectLayout(inner, span, scale, alignment ?? 'center') - ((left + right) * scale) / 2
  const y0 = height / 2 - ((top + bottom) * scale) / 2
  const map = basis([x0, y0], 0, scale, scale)
  const masks = new Map<Point[], Point[]>()
  const placement = [x0, y0, scale]
  const transformMask = (points: Point[], identity?: readonly unknown[]) => {
    if (!masks.has(points)) {
      // All parts depend on the global fit, but only this contour depends
      // on its own coordinates. Material changes are not a fit dependency.
      const fitted = identity ? reuseOutline(identity, placement, points, () => points.map(map)) : points.map(map)
      masks.set(points, fitted)
    }
    return masks.get(points)!
  }
  return parts.map((part): Part => {
    const [x, y] = map([part.root.x, part.root.y])
    const fitted: PartInstance = {
      ...part,
      root: { x, y },
      contours: part.contours.map((c) => ({
        ...c,
        points: transformMask(c.points, [part.id, c.id]),
        ...(c.contactShadow ? { contactShadow: { ...c.contactShadow, radius: c.contactShadow.radius * scale } } : {})
      }))
    }
    const relief = part.relief
    if (relief)
      fitted.relief = {
        ...relief,
        root: map(relief.root),
        length: relief.length * scale,
        width: relief.width * scale,
        sections: relief.sections.map(([u, v, w]) => [u * scale, v * scale, w * scale])
      }
    if (!('projection' in part)) return fitted
    const ellipse = part.materialEllipse
    return {
      ...part,
      ...fitted,
      ...(part.clips ? { clips: part.clips.map((clip) => transformMask(clip)) } : {}),
      ...(ellipse
        ? {
            materialEllipse: {
              center: map(ellipse.center),
              radius: ellipse.radius * scale,
              innerRadius: (ellipse.innerRadius ?? 0) * scale
            }
          }
        : {}),
      projection: (px, py) => {
        const sample = part.projection((px - x0) / scale, (py - y0) / scale)
        return { ...sample, point: map(sample.point), depth: sample.depth * scale }
      }
    }
  })
}
