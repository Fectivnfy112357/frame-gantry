import type { WorldBounds } from '@framegantry/schema'

type Pixel = [number, number]
type Clip = [number, number, number, number]

/** Bounds only propose pixels. Each proposed sample must still witness the actual
 * submitted subject mesh and all supported foreground geometry on its own ray. */
export function trackingPixels(
  bounds: WorldBounds,
  elements: readonly number[],
  viewport: { width: number; height: number }
): Pixel[] {
  const vertices: Clip[] = []
  for (const x of [bounds.min[0], bounds.max[0]])
    for (const y of [bounds.min[1], bounds.max[1]])
      for (const z of [bounds.min[2], bounds.max[2]])
        vertices.push(
          [0, 1, 2, 3].map(
            (i) => elements[i]! * x + elements[i + 4]! * y + elements[i + 8]! * z + elements[i + 12]!
          ) as Clip
        )
  const lo = (p: Clip) => p[3] + p[2]
  const hi = (p: Clip) => p[3] - p[2]
  const points = vertices.filter((p) => lo(p) >= 0 && hi(p) >= 0)
  // The extent can cross a clip plane even if none of its original corners
  // are in depth range. Clip each of its twelve edges before dividing by W.
  for (const [i, a] of vertices.entries())
    for (const bit of [1, 2, 4]) {
      if ((i & bit) !== 0) continue
      const b = vertices[i | bit]!
      for (const plane of [lo, hi]) {
        const da = plane(a),
          db = plane(b)
        if (!((da < 0 && db >= 0) || (db < 0 && da >= 0))) continue
        const t = da / (da - db)
        const p = a.map((x, k) => x + (b[k]! - x) * t) as Clip
        if ((plane === lo ? hi(p) : lo(p)) >= 0) points.push(p)
      }
    }
  let left = Infinity,
    right = -Infinity,
    top = Infinity,
    bottom = -Infinity
  for (const [x, y, , w] of points) {
    if (!Number.isFinite(w) || w <= 0) continue
    const px = ((x / w + 1) * viewport.width) / 2
    const py = ((1 - y / w) * viewport.height) / 2
    if (!Number.isFinite(px) || !Number.isFinite(py)) continue
    left = Math.min(left, px)
    right = Math.max(right, px)
    top = Math.min(top, py)
    bottom = Math.max(bottom, py)
  }
  const x0 = Math.max(Math.ceil(left - 0.5), 0),
    x1 = Math.min(Math.floor(right - 0.5), viewport.width - 1)
  const y0 = Math.max(Math.ceil(top - 0.5), 0),
    y1 = Math.min(Math.floor(bottom - 0.5), viewport.height - 1)
  if (x0 > x1 || y0 > y1) return []
  const middle = (a: number, b: number) => a + (b - a) / 2
  const xs = [middle(x0, x1), middle(x0, middle(x0, x1)), middle(middle(x0, x1), x1)]
  const ys = [middle(y0, y1), middle(y0, middle(y0, y1)), middle(middle(y0, y1), y1)]
  const seen = new Set<string>()
  return ys.flatMap((y) =>
    xs.flatMap((x): Pixel[] => {
      const p: Pixel = [Math.floor(x) + 0.5, Math.floor(y) + 0.5]
      const key = p.join(':')
      if (seen.has(key)) return []
      seen.add(key)
      return [p]
    })
  )
}
