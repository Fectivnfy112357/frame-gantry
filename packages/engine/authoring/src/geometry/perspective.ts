import type { Point } from './brush.ts'

/** 以地平线的消失点为原点，世界 y 向上。仅接受相机前方的点。 */
export function perspective(vanishing: Point, focal: number, eyeHeight: number) {
  function scale(depth: number) {
    if (!Number.isFinite(depth) || depth <= 0) throw new RangeError('depth must be positive')
    return focal / depth
  }
  function project(x: number, y: number, z: number): Point {
    const s = scale(z)
    return [vanishing[0] + x * s, vanishing[1] + (eyeHeight - y) * s]
  }
  function rows(count: number, start: number, spacing: number) {
    return Array.from({ length: count }, (_, i) => {
      const depth = start + (count - 1 - i) * spacing
      return { depth, scale: scale(depth), origin: project(0, 0, depth) }
    })
  }
  return { project, rows }
}

export function subjectLayout(width: number, span: number, zoom: number, alignment: 'center' | 'left' | 'right') {
  // 仅消费剩余留白，避免窄幅画面把主体推到画框外。
  const offset = Math.max(0, width - span * zoom) / 2
  return width / 2 + (alignment === 'left' ? -1 : alignment === 'right' ? 1 : 0) * Math.min(width / 6, offset)
}

export function clearOf(point: Point, radius: number, regions: readonly { center: Point; radius: number }[]) {
  return regions.every((r) => Math.hypot(point[0] - r.center[0], point[1] - r.center[1]) > radius + r.radius)
}
