type XY = readonly [number, number]
type Shadow = { from: string; radius: number; strength: number }
interface Entry {
  id: string
  points: readonly XY[]
}
function bounds(points: readonly XY[]) {
  return {
    minX: Math.min(...points.map(([x]) => x)),
    maxX: Math.max(...points.map(([x]) => x)),
    minY: Math.min(...points.map(([, y]) => y)),
    maxY: Math.max(...points.map(([, y]) => y))
  }
}

/** Select one plausible foreground contact source; the raster checks actual filled coverage. */
export function contactSources(parts: readonly Entry[], strength: number, radius: number) {
  const result = new Map<string, Shadow>()
  if (!strength || !radius) return result
  const b = parts.map(({ points }) => bounds(points))
  for (let receiver = 0; receiver < parts.length; receiver++) {
    const a = b[receiver]!
    let winner = -1,
      weight = 0
    for (let front = receiver + 1; front < parts.length; front++) {
      const c = b[front]!
      const overlapX = Math.min(a.maxX, c.maxX) - Math.max(a.minX, c.minX)
      const overlapY = Math.min(a.maxY, c.maxY) - Math.max(a.minY, c.minY)
      if (overlapX <= -radius || overlapY <= -radius) continue
      const value = ((overlapX + radius) * (overlapY + radius)) / (1 + (front - receiver) * 0.04)
      if (value > weight) {
        weight = value
        winner = front
      }
    }
    if (winner >= 0) result.set(parts[receiver]!.id, { from: parts[winner]!.id, radius, strength })
  }
  return result
}
