import { prepareContourSpans } from '@framegantry/det'
import { fail } from '../errors.ts'

type Point = readonly [number, number]
type Ring = readonly Point[]
type FillRule = 'nonzero' | 'evenodd'

export interface CoverageMask {
  width: number
  height: number
  scale: number
  origin: Point
  samples: Uint8Array
  source: 'outline-rasterized' | 'measured'
  errorNote: string
}

/** Ray crossings use a half-open vertical interval so shared vertices count only once. */
export function outlineContains(contours: readonly Ring[], rule: FillRule, [x, y]: Point): boolean {
  let winding = 0
  let parity = 0
  for (const ring of contours) {
    for (let i = 0; i < ring.length; i++) {
      const [ax, ay] = ring[i]!
      const [bx, by] = ring[(i + 1) % ring.length]!
      if (ay > y === by > y) continue
      if (ax + ((bx - ax) * (y - ay)) / (by - ay) <= x) continue
      parity ^= 1
      winding += by > ay ? 1 : -1
    }
  }
  return rule === 'evenodd' ? parity === 1 : winding !== 0
}

export function measuredCoverage(input: Omit<CoverageMask, 'source' | 'origin'> & { origin?: Point }): CoverageMask {
  const { width, height, scale, samples, errorNote, origin = [0, 0] } = input
  if (
    ![width, height].every((value) => Number.isSafeInteger(value) && value > 0) ||
    !Number.isSafeInteger(width * height) ||
    !Number.isFinite(scale) ||
    scale <= 0 ||
    !origin.every(Number.isFinite) ||
    !(samples instanceof Uint8Array) ||
    samples.length !== width * height ||
    typeof errorNote !== 'string' ||
    !errorNote.trim()
  )
    fail('E_DOMAIN_2D_COVERAGE', '/coverage', 'expected measured samples, their scale and a nonempty error note')
  return { width, height, scale, origin: [...origin], samples: new Uint8Array(samples), source: 'measured', errorNote }
}

export function outlineCoverage(input: {
  contours: readonly Ring[]
  rule: FillRule
  bounds: { x: number; y: number; width: number; height: number }
  scale: number
  budgetBytes: number
  layer: string
  outlineError: number
}): CoverageMask {
  const { contours, rule, bounds, scale, budgetBytes, layer, outlineError } = input
  const { x, y, width: spanX, height: spanY } = bounds
  if (
    !contours.length ||
    contours.some((ring) => ring.length < 3 || ring.some((point) => !point.every(Number.isFinite)))
  )
    fail(
      'E_AUTHORING_OUTLINE_MISSING',
      '/layers/' + layer,
      'expected finite closed contour rings; no rectangle fallback'
    )
  if (
    (rule !== 'nonzero' && rule !== 'evenodd') ||
    ![x, y, spanX, spanY, scale, outlineError].every(Number.isFinite) ||
    spanX <= 0 ||
    spanY <= 0 ||
    scale <= 0 ||
    outlineError < 0 ||
    !Number.isSafeInteger(budgetBytes) ||
    budgetBytes <= 0
  )
    fail('E_DOMAIN_2D_COVERAGE', '/layers/' + layer, 'invalid grid or error parameters')
  const width = Math.ceil(spanX * scale)
  const height = Math.ceil(spanY * scale)
  if (!Number.isSafeInteger(width * height) || width * height > budgetBytes)
    fail('E_DOMAIN_2D_COVERAGE', '/layers/' + layer, 'coverage cannot fit the declared byte budget')
  const samples = new Uint8Array(width * height)
  const step = 1 / scale
  const spans = prepareContourSpans(contours, rule, (a, b, yy) => a[0] + ((b[0] - a[0]) * (yy - a[1])) / (b[1] - a[1]))
  // Use the original represented grid centers, not a separately rounded
  // inverse transform of the boundary into sample indices.
  function firstSample(bound: number) {
    let lo = 0,
      hi = width
    while (lo < hi) {
      const m = lo + Math.floor((hi - lo) / 2)
      const offset = (m + 0.5) * step
      if (offset < spanX && x + offset < bound) lo = m + 1
      else hi = m
    }
    return lo
  }
  for (let row = 0; row < height; row++) {
    const dy = (row + 0.5) * step
    if (dy >= spanY) continue
    if (
      !spans(y + dy, (from, to) => {
        samples.fill(255, row * width + firstSample(from), row * width + firstSample(to))
      })
    )
      fail('E_DOMAIN_2D_COVERAGE', '/layers/' + layer, 'outline sample crossing is not representable')
  }
  return {
    width,
    height,
    scale,
    origin: [x, y],
    samples,
    source: 'outline-rasterized',
    errorNote:
      'cell-center sampling, step ' +
      step +
      ' design units; outline approximation ' +
      outlineError +
      '; subcell coverage is not measured'
  }
}
