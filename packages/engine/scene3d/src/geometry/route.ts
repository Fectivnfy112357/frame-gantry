import { arcSegmentAt, buildArcLength, sampleSpline3 } from '@framegantry/authoring/internal'
import { ModelDocError, type Vec3 } from '../model-doc.ts'
import type { RouteSample } from '@framegantry/schema'
import { unitDirection } from './unit-direction.ts'

/** Exact local lengths through each vertex; a corner is not rounded or replaced by a chord. */
function shapeRoute(path: readonly Vec3[], closed = false) {
  if (path.length < 2 || path.some((p) => p.length !== 3 || !p.every(Number.isFinite)))
    throw new ModelDocError('E_ROUTE_PATH', '/path', 'expected finite route vertices')
  const spans: { a: Vec3; b: Vec3; source: number; length: number }[] = []
  for (let n = 1; n < path.length + Number(closed); n++) {
    const a = path[n - 1]!,
      b = path[n % path.length]!
    const length = Math.hypot(...b.map((v, i) => v - a[i]!))
    if (!Number.isFinite(length))
      throw new ModelDocError('E_ROUTE_LENGTH', '/path/' + n, 'arc length is unrepresentable')
    if (length > 0) spans.push({ a: [...a], b: [...b], source: n, length })
  }
  const table = buildArcLength(spans.length, (i) => spans[i]!.length)
  if (!table)
    throw new ModelDocError(
      'E_ROUTE_LENGTH',
      '/path',
      spans.length ? 'arc length is unrepresentable' : 'route has zero length'
    )
  for (let i = 1; i < table.ends.length; i++)
    if (table.ends[i] === table.ends[i - 1])
      throw new ModelDocError('E_ROUTE_LENGTH', '/path/' + spans[i]!.source, 'arc length is unrepresentable')
  return {
    total: table.total,
    vertices: [0, ...table.ends],
    at(distance: number, usable?: (tangent: Vec3) => boolean) {
      const { index, start, end } = arcSegmentAt(table, distance, 'outgoing')
      const { a, b, length } = spans[index]!
      const ratio = (distance - start) / length
      const direction = ({ a, b, length }: (typeof spans)[number]) => a.map((v, i) => (b[i]! - v) / length) as Vec3
      let tangent = direction(spans[index]!)
      if (usable && !usable(tangent)) {
        // Find the nearest valid direction along this same arc, without using
        // any previously sampled frame. At equal distance use the outgoing side.
        let best = Infinity
        let bestIsForward = false
        for (let i = 0; i < spans.length; i++) {
          const lo = i === 0 ? 0 : table.ends[i - 1]!
          const hi = table.ends[i]!
          const forward =
            distance <= lo ? lo - distance : distance < hi ? 0 : closed ? table.total - distance + lo : Infinity
          const backward =
            distance >= hi ? distance - hi : distance > lo ? 0 : closed ? table.total - hi + distance : Infinity
          const separation = Math.min(forward, backward)
          const isForward = forward <= backward
          if (separation > best || (separation === best && (bestIsForward || !isForward))) continue
          const candidate = direction(spans[i]!)
          if (!usable(candidate)) continue
          best = separation
          bestIsForward = isForward
          tangent = candidate
        }
        if (best === Infinity)
          throw new ModelDocError('E_ROUTE_DIRECTION', '/sample', 'no permitted direction on this curve')
      }
      return {
        point:
          distance <= start || ratio <= 0
            ? ([...a] as Vec3)
            : distance >= end || ratio >= 1
              ? ([...b] as Vec3)
              : (a.map((v, i) => v + (b[i]! - v) * ratio) as Vec3),
        tangent
      }
    }
  }
}

export function routeSamples(path: Vec3[], spacing: number, closed = false): Vec3[] {
  if (!Number.isFinite(spacing) || spacing <= 0)
    throw new ModelDocError('E_ROUTE_PATH', '/spacing', 'expected positive spacing')
  const route = shapeRoute(path, closed)
  const count = Math.max(closed ? 3 : 1, Math.ceil(route.total / spacing))
  if (!Number.isSafeInteger(count) || count + Number(!closed) > 2 ** 32 - 1)
    throw new ModelDocError('E_ROUTE_PATH', '/spacing', 'sample count unrepresentable')
  const sampled = Array.from({ length: count }, (_, i) => route.at(route.total * (i / count)).point)
  if (!closed) sampled.push([...path.at(-1)!])
  return sampled
}

export function createCurveQuery(
  T: any,
  path: readonly Vec3[],
  matrixAt: (seconds: number) => any,
  usableWorldTangent?: (tangent: Vec3) => boolean
) {
  const query = bindCurvePolyline(T, path, matrixAt, false)
  return {
    sampleAt(fraction: number, seconds: number, metric: 'local' | 'world') {
      return query.sampleAt(fraction, seconds, metric, usableWorldTangent)
    }
  }
}

export type SpatialCurve = { points: readonly Vec3[]; closed?: boolean; tension?: number }

/** One authored shape, with one source of route lengths for local/world sampling. */
export function createAuthoredCurveQuery(T: any, source: SpatialCurve, matrixAt: (seconds: number) => any) {
  const closed = source.closed === true
  // Tension belongs to the smooth curve declaration, not existing unrounded polylines.
  const points = source.tension === undefined ? source.points : sampleSpline3(source.points, source.tension, closed, 12)
  return bindCurvePolyline(T, points, matrixAt, closed)
}

function bindCurvePolyline(T: any, path: readonly Vec3[], matrixAt: (seconds: number) => any, closed: boolean) {
  const local = shapeRoute(path, closed)
  const points = path.map((p) => [...p] as Vec3)
  let worldCache: { linear: number[]; route: ReturnType<typeof shapeRoute> } | undefined
  return {
    sampleAt(
      fraction: number,
      seconds: number,
      metric: 'local' | 'world',
      usableWorldTangent?: (tangent: Vec3) => boolean
    ) {
      if (
        !Number.isFinite(fraction) ||
        fraction < 0 ||
        fraction > 1 ||
        !Number.isFinite(seconds) ||
        (metric !== 'local' && metric !== 'world')
      )
        throw new ModelDocError('E_ROUTE_RANGE', '/sample', 'expected fraction, finite time and metric')
      const matrix = matrixAt(seconds)
      const e = matrix?.elements
      if (
        !e?.every(Number.isFinite) ||
        e[3] !== 0 ||
        e[7] !== 0 ||
        e[11] !== 0 ||
        e[15] !== 1 ||
        !Number.isFinite(matrix.determinant()) ||
        matrix.determinant() === 0
      )
        throw new ModelDocError('E_ROUTE_TRANSFORM', '/transform', 'expected invertible affine transform')
      const linear = new T.Matrix3().setFromMatrix4(matrix)
      const toVector = (p: Vec3) => new T.Vector3(...p)
      // Translation can be much larger than a span. Measure after only the
      // linear part, otherwise nearby distinct points can round together.
      let route = local
      if (metric === 'world') {
        const values = linear.elements as number[]
        if (!worldCache || values.some((value, i) => value !== worldCache!.linear[i]))
          worldCache = {
            linear: [...values],
            route: shapeRoute(
              points.map((p) => toVector(p).applyMatrix3(linear).toArray() as Vec3),
              closed
            )
          }
        route = worldCache.route
      }
      const transformDirection = (tangent: Vec3) =>
        unitDirection(toVector(tangent).applyMatrix3(linear))?.toArray() as Vec3 | undefined
      const usable = usableWorldTangent
        ? (tangent: Vec3) => {
            const inWorld = metric === 'world' ? tangent : transformDirection(tangent)
            return inWorld !== undefined && usableWorldTangent(inWorld)
          }
        : undefined
      const { point, tangent } = route.at((closed && fraction === 1 ? 0 : fraction) * route.total, usable)
      const worldPoint =
        metric === 'world'
          ? toVector(point)
              .add(new T.Vector3(e[12], e[13], e[14]))
              .toArray()
          : toVector(point).applyMatrix4(matrix).toArray()
      const worldTangent = metric === 'world' ? tangent : transformDirection(tangent)
      if (!worldPoint.every(Number.isFinite) || !worldTangent)
        throw new ModelDocError('E_ROUTE_TRANSFORM', '/transform', 'world sample is not representable')
      return { worldPoint: worldPoint as Vec3, worldTangent: worldTangent as Vec3 }
    }
  }
}

export interface RouteQuery {
  at(seconds: number): RouteSample
  arrivalAt(arcLength: number): number | null
}

/** Integrates a piecewise-constant speed plan in local metres, without frame quantization. */
export function createRouteQuery(
  path: readonly Vec3[],
  initialMetres: number,
  segments: readonly { fromSeconds: number; toSeconds: number; metresPerSecond: number }[]
): RouteQuery {
  if (!Number.isFinite(initialMetres) || initialMetres < 0 || !segments.length)
    throw new ModelDocError('E_ROUTE_PLAN', '/segments', 'expected a finite forward plan')
  let distance = initialMetres
  const spans = segments.map(({ fromSeconds, toSeconds, metresPerSecond }, i) => {
    if (
      ![fromSeconds, toSeconds, metresPerSecond].every(Number.isFinite) ||
      fromSeconds < 0 ||
      toSeconds <= fromSeconds ||
      metresPerSecond < 0 ||
      (i > 0 && fromSeconds !== segments[i - 1]!.toSeconds)
    )
      throw new ModelDocError(
        'E_ROUTE_PLAN',
        '/segments/' + i,
        'expected contiguous, ordered intervals and nonnegative speed'
      )
    const start = distance
    distance += (toSeconds - fromSeconds) * metresPerSecond
    if (!Number.isFinite(distance) || (metresPerSecond > 0 && distance <= start))
      throw new ModelDocError('E_ROUTE_PLAN', '/segments/' + i, 'distance exceeds numeric precision')
    return { fromSeconds, toSeconds, metresPerSecond, start, end: distance }
  })
  const route = shapeRoute(path)
  if (distance > route.total) throw new ModelDocError('E_ROUTE_RANGE', '/segments', 'plan exceeds local route length')
  const locate = (value: number, key: 'toSeconds' | 'end') => {
    let lo = 0,
      hi = spans.length - 1
    while (lo < hi) {
      const m = (lo + hi) >>> 1
      if (spans[m]![key] < value) lo = m + 1
      else hi = m
    }
    return spans[lo]!
  }
  const arrivalAt = (metres: number): number | null => {
    if (!Number.isFinite(metres) || metres < initialMetres || metres > distance) return null
    const s = locate(metres, 'end')
    if (metres === s.start) return s.fromSeconds
    if (metres === s.end) return s.toSeconds
    return s.fromSeconds + (metres - s.start) / s.metresPerSecond
  }
  return {
    at(seconds) {
      if (!Number.isFinite(seconds) || seconds < spans[0]!.fromSeconds || seconds > spans.at(-1)!.toSeconds)
        throw new ModelDocError('E_ROUTE_RANGE', '/seconds', 'time outside route plan')
      const s = locate(seconds, 'toSeconds')
      const arcLength = seconds === s.toSeconds ? s.end : s.start + (seconds - s.fromSeconds) * s.metresPerSecond
      const { point: position, tangent } = route.at(arcLength)
      return { seconds, arcLength, position, tangent, arrivalSeconds: arrivalAt(arcLength)! }
    },
    arrivalAt
  }
}

export interface SweepSpec {
  path: Vec3[]
  profile: [number, number][]
  steps: number
  closed?: boolean
}

function checkSweepCapacity(edges: number, spans: number) {
  // Three's unbeveled extrusion builds 6 unindexed vertices per wall quad
  // and at most 6 per section triangle for the two caps (including hidden
  // closed-loop caps). Its temporary xyz storage is a JavaScript Array.
  const xyzCount = 18 * (edges * spans + (edges - 2))
  if (!Number.isSafeInteger(xyzCount) || xyzCount > 2 ** 32 - 1)
    throw new ModelDocError('E_SWEEP_CAPACITY', '/steps', 'sweep exceeds the extrusion buffer capacity')
}

export function sweepProfile(T: any, { path, profile, steps, closed = false }: SweepSpec) {
  if (
    path.length < 2 ||
    profile.length < 3 ||
    !Number.isSafeInteger(steps) ||
    steps < 1 ||
    path.some(
      (p, i) => p.length !== 3 || !p.every(Number.isFinite) || (i > 0 && p.every((v, k) => v === path[i - 1]![k]))
    ) ||
    profile.some((p) => p.length !== 2 || !p.every(Number.isFinite))
  )
    throw new ModelDocError('E_SWEEP_INPUT', '/sweep', 'invalid path, profile or sampling')
  // A repeated last point may explicitly close a section; it is not an
  // independent edge. None of its other authored edges may disappear.
  const hasClosingPoint = profile[0]!.every((v, i) => v === profile.at(-1)![i])
  const edges = profile.length - Number(hasClosingPoint)
  if (edges < 3) throw new ModelDocError('E_SWEEP_SECTION', '/profile', 'expected at least three section edges')
  // Before constructing even the stations, reject a result too large for
  // Three's arrays. Every route vertex and uniform station is retained, so the
  // larger independent span count is a lower bound on the combined station set.
  const route = shapeRoute(path, closed)
  checkSweepCapacity(edges, Math.max(steps, route.vertices.length - 1))
  const section = new T.Shape(profile.map((p) => new T.Vector2(...p)))
  const area = T.ShapeUtils.area(section.getPoints())
  if (!Number.isFinite(area) || area === 0)
    throw new ModelDocError('E_SWEEP_SECTION', '/profile', 'expected nonzero signed area')
  const stations = [
    ...new Set([...route.vertices, ...Array.from({ length: steps + 1 }, (_, i) => route.total * (i / steps))])
  ].sort((a, b) => a - b)
  checkSweepCapacity(edges, stations.length - 1)
  const samples = stations.map((d) => route.at(d))
  if (closed) samples[samples.length - 1] = samples[0]!
  const tangents = samples.map((s) => new T.Vector3(...s.tangent))
  const normals: any[] = [],
    binormals: any[] = []
  let normal = new T.Vector3()
  const first = tangents[0]
  const seed = Math.abs(first.z) < 0.8 ? new T.Vector3(0, 0, 1) : new T.Vector3(1, 0, 0)
  normal.copy(seed).addScaledVector(first, -seed.dot(first)).normalize()
  for (let i = 0; i < tangents.length; i++) {
    const tangent = tangents[i]
    if (i > 0) {
      const prev = tangents[i - 1]
      const axis = new T.Vector3().crossVectors(prev, tangent)
      const sin = axis.length()
      // Exactly reversed tangent can rotate about the transported normal (leaves that direction unchanged).
      if (sin > Number.EPSILON) normal.applyAxisAngle(axis.multiplyScalar(1 / sin), Math.atan2(sin, prev.dot(tangent)))
      normal = normal.clone().addScaledVector(tangent, -normal.dot(tangent)).normalize()
    }
    normals.push(normal.clone())
  }
  if (closed) {
    const last = normals.at(-1)
    const angle = Math.atan2(first.dot(new T.Vector3().crossVectors(last, normals[0])), last.dot(normals[0]))
    for (let i = 1; i < normals.length; i++)
      normals[i].applyAxisAngle(tangents[i], (angle * stations[i]!) / route.total)
    normals[normals.length - 1] = normals[0].clone()
  }
  for (let i = 0; i < tangents.length; i++) binormals.push(new T.Vector3().crossVectors(tangents[i], normals[i]))
  const extrudePath = new T.Curve()
  extrudePath.getSpacedPoints = () => samples.map(({ point }) => new T.Vector3(...point))
  extrudePath.computeFrenetFrames = () => ({ tangents, normals, binormals })
  const geometry = new T.ExtrudeGeometry(section, { steps: stations.length - 1, extrudePath, bevelEnabled: false })
  // Inspect the real Three buffer, not just the valid double-precision
  // path/frames: quantization can silently collapse either a ring or the wall
  // between adjacent rings, and non-finite attributes are never drawable.
  const [caps, sides] = geometry.groups
  const position = geometry.getAttribute('position')
  const faceNormal = geometry.getAttribute('normal')
  const uv = geometry.getAttribute('uv')
  if (sides.count !== edges * (stations.length - 1) * 6 || (!closed && caps.count === 0)) {
    geometry.dispose()
    throw new ModelDocError('E_SWEEP_SECTION', '/profile', 'extrusion lost section edges or end faces')
  }
  const refuse = (why: string): never => {
    geometry.dispose()
    throw new ModelDocError('E_SWEEP_GEOMETRY', '/sweep', why)
  }
  if (![position, faceNormal, uv].every((attribute) => attribute.array.every(Number.isFinite)))
    refuse('extrusion attributes are not finite in Float32')
  const start = closed ? sides.start : 0
  for (let i = start; i < position.count; i += 3) {
    // ExtrudeGeometry is non-indexed: each stored normal belongs to one
    // rendered face and stands at zero for a collapsed triangle.
    if (faceNormal.getX(i) === 0 && faceNormal.getY(i) === 0 && faceNormal.getZ(i) === 0)
      refuse('section or adjacent station faces collapsed in Float32')
  }
  if (closed) {
    geometry.groups.shift()
    geometry.setDrawRange(sides.start, sides.count)
  }
  const frames = samples.map((s, i) => ({
    origin: s.point,
    x: binormals[i].clone().negate().toArray() as Vec3,
    y: normals[i].toArray() as Vec3,
    z: s.tangent
  }))
  return { geometry, length: route.total, frames }
}
