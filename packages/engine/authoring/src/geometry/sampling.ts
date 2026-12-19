import { fail } from '../errors.ts'
import { filledBands, filledSpanAt } from './filled-area.ts'

type Point = readonly [number, number]
type Ring = readonly Point[]
/** Coverage can drive point placement, but it never supplies a vector boundary. */
type CoverageSamples = {
  width: number
  height: number
  scale: number
  origin: Point
  samples: Uint8Array
  source: 'outline-rasterized' | 'measured'
  errorNote: string
}
type CoverageProvenance = Readonly<Omit<CoverageSamples, 'samples'>>
type Affine = readonly [number, number, number, number, number, number]
type Contours = Readonly<{ rings: readonly Ring[]; fillRule: 'nonzero' | 'evenodd' }>
type Region =
  | { id: string; kind: 'boundary'; path: Ring; closed?: boolean }
  | { id: string; kind: 'area'; boundary: Ring; holes?: readonly Ring[] }
  | { id: string; kind: 'coverage'; mask: CoverageSamples }
  | ({ id: string; kind: 'outline' } & Contours)

export interface PointTargetSet {
  readonly unit: 'design' | 'pixel'
  readonly transform: Affine
  readonly regions: ReadonlyArray<
    Readonly<{
      id: string
      boundary: Ring
      holes: readonly Ring[]
      /** An oriented fill cannot be described as one outer ring and a list of holes. */
      outline?: Contours
      coverage?: CoverageProvenance
      area: number
      share: number
    }>
  >
  readonly points: ReadonlyArray<Readonly<{ x: number; y: number; regionId: string; pointId: string }>>
  readonly unplaced: null | Readonly<{ requested: number; placed: number; reason: 'min-spacing' | 'area' }>
}

type Edge = { a: Point; b: Point }
type Prepared = {
  measure: number
  area: number
  boundary: Ring
  holes: readonly Ring[]
  outline?: Contours
  coverage?: CoverageProvenance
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
function choose(by: Region, spend?: () => void): Prepared {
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
      const { width, height, scale, origin, samples, source, errorNote } = by.mask
      if (
        !Number.isSafeInteger(width) ||
        !Number.isSafeInteger(height) ||
        !Number.isSafeInteger(width * height) ||
        width <= 0 ||
        height <= 0 ||
        !(samples instanceof Uint8Array) ||
        samples.length !== width * height ||
        (source !== 'measured' && source !== 'outline-rasterized') ||
        !Number.isFinite(scale) ||
        scale <= 0 ||
        !Array.isArray(origin) ||
        origin.length !== 2 ||
        ![...origin].every(Number.isFinite) ||
        typeof errorNote !== 'string' ||
        !errorNote.trim()
      )
        bad('coverage needs byte samples, scale, provenance and error information')
      const [x, y] = origin
      if (
        !(x + width / scale > x) ||
        !(y + height / scale > y) ||
        ![x + width / scale, y + height / scale].every(Number.isFinite)
      )
        bad('coverage grid cannot be represented in target units')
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
        coverage: { width, height, scale, origin: [x, y], source, errorNote },
        // The rectangular image extent is not an authored contour.
        boundary: [],
        holes: [],
        read(u, v) {
          const target = u * total
          const cell = locate(cells, target)
          const along = (target - cell.start) / (cell.end - cell.start)
          return [x + ((cell.i % width) + v) / scale, y + (Math.floor(cell.i / width) + along) / scale]
        }
      }
    }
    case 'area':
      return byArea([by.boundary, ...(by.holes ?? [])], 'evenodd', copy(by.boundary), (by.holes ?? []).map(copy), spend)
    case 'outline': {
      const rings = by.rings.map(copy)
      return { ...byArea(rings, by.fillRule, [], [], spend), outline: { rings, fillRule: by.fillRule } }
    }
  }
}
function byArea(
  rings: readonly Ring[],
  rule: Contours['fillRule'],
  boundary: Ring,
  holes: readonly Ring[],
  spend?: () => void
): Prepared {
  if (rule !== 'nonzero' && rule !== 'evenodd') bad('invalid contour fill rule')
  rings.forEach((ring) => verify(ring, 3))
  const { area, bands } = filledBands(rings, rule, spend)
  return {
    measure: area,
    area,
    boundary,
    holes,
    read(u, v) {
      const target = u * area
      const band = locate(bands, target)
      const portion = (target - band.start) / (band.end - band.start)
      const goal = (portion * (band.w0 + band.w1)) / 2
      let a = 0,
        b = 1
      // Invert the integral of the linear width distribution within the band.
      for (let j = 0; j < 48; j++) {
        const t = (a + b) / 2
        if (band.w0 * t + ((band.w1 - band.w0) * t * t) / 2 < goal) a = t
        else b = t
      }
      let y = mix(band.lo, band.hi, (a + b) / 2)
      if (!(band.lo < y && y < band.hi)) {
        // An exact cumulative-area break can land at a collapsed tip.
        // Read inside the adopted band, not from the neighboring ring.
        const near = y <= band.lo ? 2 ** -40 : 1 - 2 ** -40
        y = mix(band.lo, band.hi, near)
        if (!(band.lo < y && y < band.hi)) y = mix(band.lo, band.hi, 0.5)
      }
      const spans = band.spans.map((span) => filledSpanAt(span, y))
      const total = spans.reduce((width, [left, right]) => width + Math.max(0, right - left), 0)
      if (!Number.isFinite(total) || !(total > 0)) return bad('curve integration did not resolve a point')
      let offset = v * total
      for (const [left, right] of spans) {
        const width = Math.max(0, right - left)
        if (offset < width) return [left + offset, y]
        offset -= width
      }
      return bad('curve integration did not resolve a point')
    }
  }
}

const idOrder = (a: string, b: string) => (a === b ? 0 : a < b ? -1 : 1)

/** Index the already accepted points, preserving the exact distance rule and selection order. */
function spacingRejector(spacing: number, accepted: readonly PointTargetSet['points'][number][]) {
  const cells = new Map<string, Point[]>()
  const preciseScan: Point[] = []
  const key = (x: number, y: number) => x + ':' + y
  return (x: number, y: number): boolean => {
    const near = (a: number, b: number) => Math.hypot(x - a, y - b) < spacing
    const col = Math.floor(x / spacing / 2)
    const row = Math.floor(y / spacing / 2)
    // At extreme coordinate/spacing ratios, division can lose entire cell
    // indices. Keep these points on an exact scan rather than bucketing them.
    if (Math.abs(col) >= 2 ** 40 || Math.abs(row) >= 2 ** 40) {
      if (accepted.some((point) => near(point.x, point.y))) return true
      preciseScan.push([x, y])
      return false
    }
    if (preciseScan.some(([a, b]) => near(a, b))) return true
    // Cells are twice the spacing, leaving room for division rounding.
    for (let dy = -1; dy <= 1; dy++)
      for (let dx = -1; dx <= 1; dx++) {
        if (cells.get(key(col + dx, row + dy))?.some(([a, b]) => near(a, b))) return true
      }
    const bucket = key(col, row)
    const group = cells.get(bucket)
    if (group) group.push([x, y])
    else cells.set(bucket, [[x, y]])
    return false
  }
}

export function sampleTargets(
  input: {
    regions: readonly Region[]
    count?: number
    density?: number
    minSpacing?: number
    unit: PointTargetSet['unit']
    transform: Affine
  },
  maxPoints = Number.MAX_SAFE_INTEGER,
  spend?: () => void
): PointTargetSet {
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
      const prepared = choose(region, spend)
      if (!Number.isFinite(prepared.measure) || prepared.measure < 0) bad('invalid region measure')
      return { id: region.id, prepared, share: 0, remainder: 0 }
    })
  const total = plan.reduce((n, r) => n + r.prepared.measure, 0)
  if (!Number.isFinite(total)) bad('combined region measure is not finite')
  const requested = input.count ?? Math.round(total * input.density!)
  if (!Number.isSafeInteger(requested) || requested < 0) bad('sample count must be a nonnegative safe integer')
  if (requested > maxPoints) bad('sample count exceeds consumer budget')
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
  const rejectsSpacing = minSpacing ? spacingRejector(minSpacing, output) : undefined
  for (const p of plan) {
    for (let i = 0; i < p.share; i++) {
      const [x, y] = p.prepared.read((i + 0.5) / p.share, ((i + 1) * 0.6180339887498949) % 1)
      // A deterministic placement gets one candidate per share, never unbounded retries.
      if (!Number.isFinite(x) || !Number.isFinite(y)) bad('sample position is not finite')
      if (rejectsSpacing?.(x, y)) continue
      output.push({ x, y, regionId: p.id, pointId: JSON.stringify([p.id, i]) })
    }
  }
  return {
    unit,
    transform: [...transform],
    points: output,
    regions: plan.map(({ id, prepared: { boundary, holes, outline, coverage, area }, share }) => ({
      id,
      boundary,
      holes,
      ...(outline ? { outline } : {}),
      ...(coverage ? { coverage } : {}),
      area,
      share
    })),
    unplaced:
      output.length === requested
        ? null
        : { requested, placed: output.length, reason: total && minSpacing ? 'min-spacing' : 'area' }
  }
}
