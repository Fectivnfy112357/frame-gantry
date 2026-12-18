import { fail } from '../errors.ts'

type Point = readonly [number, number]
type Ring = readonly Point[]
/** Actual coverage input consumed by the target sampler; no rasterizer or
 * origin discriminator is needed to sample an accepted mask. */
type CoverageSamples = {
  width: number
  height: number
  scale: number
  origin: Point
  samples: Uint8Array
  errorNote: string
}
type Affine = readonly [number, number, number, number, number, number]
type Region =
  | { id: string; kind: 'boundary'; path: Ring; closed?: boolean }
  | { id: string; kind: 'area'; boundary: Ring; holes?: readonly Ring[] }
  | { id: string; kind: 'coverage'; mask: CoverageSamples }

export interface PointTargetSet {
  unit: 'design' | 'pixel'
  transform: Affine
  regions: ReadonlyArray<{ id: string; boundary: Ring; holes: readonly Ring[]; area: number; share: number }>
  points: ReadonlyArray<{ x: number; y: number; regionId: string; pointId: string }>
  unplaced: null | { requested: number; placed: number; reason: 'min-spacing' | 'area' }
}

type Edge = { a: Point; b: Point }
type Prepared = {
  measure: number
  area: number
  boundary: Ring
  holes: readonly Ring[]
  read(u: number, v: number): Point
}
const bad = (why: string): never => fail('E_DOMAIN_2D_SAMPLE_INPUT', '/targets', why)
const mix = (a: number, b: number, u: number) => a + (b - a) * u
const copy = (points: Ring): Ring => points.map(([x, y]) => [x, y])
function verify(r: Ring, min: number) {
  if (r.length < min || r.some((p) => p.length !== 2 || !p.every(Number.isFinite))) bad('invalid boundary')
}
function edges(r: Ring, loop: boolean): Edge[] {
  return r.slice(0, loop ? r.length : r.length - 1).map((a, i) => ({ a, b: r[(i + 1) % r.length]! }))
}
const crosses = ({ a, b }: Edge, y: number) => a[1] > y !== b[1] > y
const xAt = ({ a, b }: Edge, y: number) => mix(a[0], b[0], (y - a[1]) / (b[1] - a[1]))
function locate<T extends { end: number }>(runs: readonly T[], n: number): T {
  let left = 0,
    right = runs.length - 1
  while (left < right) {
    const middle = Math.floor((left + right) / 2)
    if (n < runs[middle]!.end) right = middle
    else left = middle + 1
  }
  return runs[left]!
}
function choose(by: Region): Prepared {
  switch (by.kind) {
    case 'boundary': {
      verify(by.path, 2)
      let length = 0
      const segments = edges(by.path, !!by.closed).flatMap(({ a, b }) => {
        const size = Math.hypot(b[0] - a[0], b[1] - a[1])
        if (!size) return []
        const start = length
        length += size
        return [{ a, b, start, size, end: length }]
      })
      return {
        measure: length,
        area: 0,
        boundary: copy(by.path),
        holes: [],
        read(u) {
          const target = u * length
          const seg = locate(segments, target)
          const t = (target - seg.start) / seg.size
          return [mix(seg.a[0], seg.b[0], t), mix(seg.a[1], seg.b[1], t)]
        }
      }
    }
    case 'coverage': {
      const { width, height, scale, origin, samples, errorNote } = by.mask
      if (
        !Number.isSafeInteger(width * height) ||
        width <= 0 ||
        height <= 0 ||
        samples.length !== width * height ||
        !Number.isFinite(scale) ||
        scale <= 0 ||
        !origin.every(Number.isFinite) ||
        !errorNote.trim()
      )
        bad('coverage needs samples, scale and error information')
      const [x, y] = origin
      const w = width / scale,
        h = height / scale
      let total = 0
      const cells: Array<{ start: number; end: number; i: number }> = []
      for (const [i, alpha] of samples.entries()) {
        if (!alpha) continue
        const start = total
        total += alpha / 255
        cells.push({ start, end: total, i })
      }
      const area = total / (scale * scale)
      return {
        measure: area,
        area,
        boundary: [
          [x, y],
          [x + w, y],
          [x + w, y + h],
          [x, y + h]
        ],
        holes: [],
        read(u, v) {
          const target = u * total
          const cell = locate(cells, target)
          const along = (target - cell.start) / (cell.end - cell.start)
          return [x + ((cell.i % width) + v) / scale, y + (Math.floor(cell.i / width) + along) / scale]
        }
      }
    }
    case 'area': {
      const rings = [by.boundary, ...(by.holes ?? [])]
      rings.forEach((r) => verify(r, 3))
      const all = rings.flatMap((r) => edges(r, true))
      const rows = [...new Set(rings.flat().map((p) => p[1]))].sort((a, b) => a - b)
      let area = 0
      // Each band of a simple polygon with disjoint holes has a fixed sequence
      // of boundary edges. Integrate its linear widths exactly, with no grid bias.
      const bands = rows.slice(1).flatMap((hi, i) => {
        const lo = rows[i]!,
          mid = (lo + hi) / 2
        const hit = all.filter((e) => crosses(e, mid)).sort((a, b) => xAt(a, mid) - xAt(b, mid))
        if (hit.length % 2) bad('unpaired contour intersections')
        const intervals: Array<readonly [Edge, Edge]> = []
        for (let j = 0; j < hit.length; j += 2) intervals.push([hit[j]!, hit[j + 1]!])
        const width = (at: number) => intervals.reduce((n, [l, r]) => n + xAt(r, at) - xAt(l, at), 0)
        const w0 = width(lo),
          w1 = width(hi)
        if (w0 < 0 || w1 < 0) bad('contours intersect inside an ordinate band')
        const size = ((w0 + w1) * (hi - lo)) / 2
        if (!size) return []
        const start = area
        area += size
        return [{ lo, hi, w0, w1, start, end: area, intervals }]
      })
      return {
        measure: area,
        area,
        boundary: copy(by.boundary),
        holes: (by.holes ?? []).map(copy),
        read(u, v) {
          const target = u * area,
            band = locate(bands, target)
          const goal = (target - band.start) / (band.hi - band.lo)
          let a = 0,
            b = 1
          for (let j = 0; j < 48; j++) {
            const t = (a + b) / 2
            if (band.w0 * t + ((band.w1 - band.w0) * t * t) / 2 < goal) a = t
            else b = t
          }
          const t = (a + b) / 2,
            y = mix(band.lo, band.hi, t)
          let offset = v * mix(band.w0, band.w1, t)
          for (const [l, r] of band.intervals) {
            const left = xAt(l, y),
              width = xAt(r, y) - left
            if (offset < width) return [left + offset, y]
            offset -= width
          }
          return bad('curve integration did not resolve a point')
        }
      }
    }
  }
}
const idOrder = (a: string, b: string) => (a === b ? 0 : a < b ? -1 : 1)

export function sampleTargets(input: {
  regions: readonly Region[]
  count?: number
  density?: number
  minSpacing?: number
  unit: PointTargetSet['unit']
  transform: Affine
}): PointTargetSet {
  const { unit, transform, minSpacing = 0 } = input
  if (
    (unit !== 'design' && unit !== 'pixel') ||
    !transform.every(Number.isFinite) ||
    transform.length !== 6 ||
    !Number.isFinite(minSpacing) ||
    minSpacing < 0 ||
    (input.count === undefined) === (input.density === undefined) ||
    (input.density !== undefined && (!Number.isFinite(input.density) || input.density < 0))
  )
    bad('invalid unit, transform, spacing or count/density')
  if (input.regions.some((r) => r.kind === 'boundary') && input.regions.some((r) => r.kind !== 'boundary'))
    bad('arc length and area require separate requests')
  const ids = new Set<string>()
  const plan = [...input.regions]
    .sort((a, b) => idOrder(a.id, b.id))
    .map((region) => {
      if (!region.id.trim() || ids.has(region.id)) bad('region identity must be unique')
      ids.add(region.id)
      const prepared = choose(region)
      if (!Number.isFinite(prepared.measure) || prepared.measure < 0) bad('invalid region measure')
      return { id: region.id, prepared, share: 0, remainder: 0 }
    })
  const total = plan.reduce((n, r) => n + r.prepared.measure, 0)
  const requested = input.count ?? Math.round(total * input.density!)
  if (!Number.isSafeInteger(requested) || requested < 0) bad('sample count must be a nonnegative safe integer')
  if (total) {
    for (const p of plan) {
      const exact = (p.prepared.measure / total) * requested
      p.share = Math.floor(exact)
      p.remainder = exact - p.share
    }
    const remainder = requested - plan.reduce((n, r) => n + r.share, 0)
    const ranked = plan
      .filter((p) => p.prepared.measure > 0)
      .sort((a, b) => b.remainder - a.remainder || idOrder(a.id, b.id))
    for (const p of ranked.slice(0, remainder)) p.share++
  }
  const output: PointTargetSet['points'][number][] = []
  for (const p of plan) {
    for (let i = 0; i < p.share; i++) {
      const [x, y] = p.prepared.read((i + 0.5) / p.share, ((i + 1) * 0.6180339887498949) % 1)
      // A deterministic placement gets one candidate per share, never unbounded retries.
      if (minSpacing && output.some((q) => Math.hypot(x - q.x, y - q.y) < minSpacing)) continue
      output.push({ x, y, regionId: p.id, pointId: JSON.stringify([p.id, i]) })
    }
  }
  return {
    unit,
    transform: [...transform],
    points: output,
    regions: plan.map(({ id, prepared: { boundary, holes, area }, share }) => ({ id, boundary, holes, area, share })),
    unplaced:
      output.length === requested
        ? null
        : { requested, placed: output.length, reason: total && minSpacing ? 'min-spacing' : 'area' }
  }
}
