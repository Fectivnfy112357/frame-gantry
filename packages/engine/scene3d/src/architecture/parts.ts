import { ModelDocError, type Vec3 } from '../model-doc.ts'
import { routeSamples } from '../geometry/route.ts'

type Section = [number, number]

export function railParts(path: Vec3[], height: number, spacing: number, width: number, closed = false) {
  if (!Number.isFinite(height) || height <= 0)
    throw new ModelDocError('E_RAIL_HEIGHT', '/height', 'expected positive rail height')
  if (!Number.isFinite(width) || width <= 0)
    throw new ModelDocError('E_BEAM_SECTION', '/section', 'expected positive rail section')
  const posts = routeSamples(path, spacing, closed)
  const raised = ([x, y, z]: Vec3): Vec3 => [x, y + height, z]
  const raw = closed ? [...path, path[0]!] : path
  const line = raw.filter((p, i) => i === 0 || p.some((v, k) => v !== raw[i - 1]![k])).map(raised)
  const section: Section = [width, width]
  return {
    top: line,
    parts: [
      ...posts.map((from) => ({ from, to: raised(from), section })),
      ...line.slice(1).map((to, i) => ({ from: line[i]!, to, section }))
    ]
  }
}

export function stairParts(a: Vec3, b: Vec3, width: number, count: number) {
  const dx = b[0] - a[0],
    dz = b[2] - a[2]
  const run = Math.hypot(dx, dz),
    rise = (b[1] - a[1]) / count
  if (
    !Number.isSafeInteger(count) ||
    count < 1 ||
    ![...a, ...b, run, rise, width].every(Number.isFinite) ||
    !run ||
    !rise ||
    width <= 0
  )
    throw new ModelDocError(
      'E_STAIRS',
      '/stairs',
      'expected distinct sloped endpoints, positive width and finite count'
    )
  const yaw = Math.atan2(dx, dz)
  return Array.from({ length: count }, (_, i) => {
    const t = (i + 0.5) / count
    return {
      position: [a[0] + dx * t, a[1] + rise * (i + 0.5), a[2] + dz * t] as Vec3,
      size: [width, Math.abs(rise), run / count] as Vec3,
      yaw
    }
  })
}
