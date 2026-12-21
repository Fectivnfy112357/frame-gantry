import clipping, { type Polygon } from 'polygon-clipping'
import { fail } from '../errors.ts'
import { assertPoly, type Poly } from '../types.ts'
import { distanceToEdge } from './geom.ts'
import { catmullRom, fitAnchors, snapPolygonToGrid } from './snap.ts'
import { filledArea } from './filled-area.ts'

interface FitOptions {
  maxAnchors?: number
  tension?: number
  segments?: number
  cell?: number
  maxError?: number
}

function reject(reason: string): never {
  return fail('E_AUTHORING_CONTOUR_FIT', '/rings', reason)
}
function topology(rings: Poly[]) {
  const polygons = rings.map((ring): Polygon => [ring.map((p) => [p.x, p.y])])
  // 等值线的每条边界代表奇偶翻转，比较拟合前后实际填充的连通块及其孔。
  const parts = clipping.xor(polygons[0]!, ...polygons.slice(1))
  const holes = parts.map((part) => part.length - 1).sort((a, b) => a - b)
  if (!parts.length || parts.reduce((n, part) => n + part.length, 0) !== rings.length)
    reject('ambiguous or collapsed boundary')
  const area = filledArea(
    polygons.map((p) => p[0]!),
    'evenodd'
  )
  if (!Number.isFinite(area) || area <= 0) reject('unrepresentable coverage')
  return { holes, area }
}

// 对每条源线段选一个目标段。到凸集的距离在源段两端取最大值，得到保守上界。
// 不同细分密度可能高估真实 Hausdorff 距离，不能反向用作误差下界。
function bound(a: Poly, b: Poly) {
  let error = 0
  let p = a.at(-1)!
  for (const q of a) {
    let u = b.at(-1)!,
      best = Infinity
    for (const v of b) {
      best = Math.min(best, Math.max(distanceToEdge(p, u, v), distanceToEdge(q, u, v)))
      u = v
      if (best <= error) break
    }
    error = Math.max(error, best)
    p = q
  }
  return error
}
export function fitContours(input: Poly[], options: FitOptions = {}) {
  const { cell, maxAnchors, tension, segments, maxError } = options
  if (
    !Array.isArray(input) ||
    !input.length ||
    (maxError !== undefined && (!Number.isFinite(maxError) || maxError < 0)) ||
    (maxAnchors !== undefined && (!Number.isSafeInteger(maxAnchors) || maxAnchors < 3)) ||
    (segments !== undefined && tension === undefined)
  )
    reject('invalid rings, sampling or budgets')
  const source = input.map((ring, i) => assertPoly(ring, '/rings/' + i, 'E_AUTHORING_CONTOUR_FIT'))
  const original = topology(source)
  const anchors = source.map((ring) =>
    maxAnchors === undefined || ring.length <= maxAnchors ? ring : fitAnchors(ring, maxAnchors)
  )
  const rings = anchors.map((points) => {
    const line = tension === undefined ? points : catmullRom(points, { tension, segments, closed: true })
    return cell === undefined ? line : snapPolygonToGrid(line, cell)
  })
  const result = topology(rings)
  if (result.holes.length !== original.holes.length || result.holes.some((n, i) => original.holes[i] !== n))
    reject('fit changed connectivity')
  let forward = 0,
    reverse = 0
  source.forEach((ring, i) => {
    forward = Math.max(forward, bound(ring, rings[i]!))
    reverse = Math.max(reverse, bound(rings[i]!, ring))
  })
  const errorBound = Math.max(forward, reverse)
  if (!Number.isFinite(errorBound) || (maxError !== undefined && errorBound > maxError))
    reject('final contour error bound exceeds budget')
  return {
    rings,
    anchors,
    fillRule: 'evenodd' as const,
    forward,
    reverse,
    errorBound,
    area: result.area,
    areaChange: result.area - original.area,
    holesPerComponent: result.holes
  }
}
