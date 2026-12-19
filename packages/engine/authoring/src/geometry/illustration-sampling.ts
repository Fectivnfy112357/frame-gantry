import { prepareContourSpans } from '@framegantry/det'
import { fail } from '../errors.ts'
import { sampleTargets } from './sampling.ts'

type Point = readonly [number, number]
type Region =
  | { id: string; kind: 'outline'; rings: readonly (readonly Point[])[]; fillRule: 'evenodd' | 'nonzero' }
  | {
      id: string
      kind: 'coverage'
      width: number
      height: number
      scale: number
      origin: Point
      samples: readonly number[]
      source: 'outline-rasterized' | 'measured'
      errorNote: string
    }

export type IllustrationSampling = {
  regions: readonly Region[]
} & ({ count: number; density?: never } | { density: number; count?: never })

function reject(path: string, message: string): never {
  return fail('E_AUTHORING_ILLUSTRATION', '/sampling' + path, message)
}

const record = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v)
function fields(value: Record<string, unknown>, names: string[], path: string) {
  for (const key of Object.keys(value)) if (!names.includes(key)) reject(path + '/' + key, 'unknown sampling option')
}

export function illustrationMarks(input: IllustrationSampling, width: number, height: number) {
  if (!record(input) || !Array.isArray(input.regions) || !input.regions.length)
    reject('', 'expected a nonempty region list and count or density')
  fields(input, ['regions', 'count', 'density'], '')
  const budget = width * height
  if (input.regions.length > budget) reject('/regions', 'region count exceeds canvas pixel count')
  let cells = 0
  const regions = Array.from(
    input.regions,
    (region: Region, i: number): Parameters<typeof sampleTargets>[0]['regions'][number] => {
      const path = '/regions/' + i
      if (!record(region) || typeof region.id !== 'string') reject(path, 'expected named outline or coverage')
      const { id, kind } = region
      function onCanvas(p: unknown): p is Point {
        return (
          Array.isArray(p) &&
          p.length === 2 &&
          Number.isFinite(p[0]) &&
          Number.isFinite(p[1]) &&
          p[0] >= 0 &&
          p[1] >= 0 &&
          p[0] <= width &&
          p[1] <= height
        )
      }
      if (kind === 'outline') {
        fields(region, ['id', 'kind', 'rings', 'fillRule'], path)
        if (!Array.isArray(region.rings) || !region.rings.length)
          reject(path + '/rings', 'expected closed rings in canvas pixel coordinates')
        for (const ring of region.rings) {
          if (!Array.isArray(ring) || ring.length < 3)
            reject(path + '/rings', 'each closed ring needs at least three points')
          cells += ring.length
          if (cells > budget) reject(path + '/rings', 'sampling input exceeds canvas pixel budget')
          for (const p of ring) if (!onCanvas(p)) reject(path + '/rings', 'expected points in canvas pixel coordinates')
        }
        return { id, kind, rings: region.rings, fillRule: region.fillRule }
      }
      if (kind === 'coverage') {
        fields(region, ['id', 'kind', 'width', 'height', 'scale', 'origin', 'samples', 'source', 'errorNote'], path)
        const { width: w, height: h, scale, origin, samples, source, errorNote } = region
        if (!Number.isSafeInteger(w) || !Number.isSafeInteger(h) || w < 1 || h < 1)
          reject(path, 'expected positive integer coverage dimensions')
        const size = w * h
        if (
          !Number.isSafeInteger(size) ||
          !Array.isArray(samples) ||
          samples.length !== size ||
          !Number.isFinite(scale) ||
          scale <= 0 ||
          !onCanvas(origin) ||
          origin[0] + w / scale > width ||
          origin[1] + h / scale > height
        )
          reject(path, 'expected finite coverage grid wholly inside canvas, in samples per pixel')
        if (source !== 'measured' && source !== 'outline-rasterized')
          reject(path + '/source', 'missing coverage provenance')
        if (typeof errorNote !== 'string' || !errorNote.trim())
          reject(path + '/errorNote', 'missing coverage error information')
        cells += size
        if (cells > budget) reject(path + '/samples', 'sampling input exceeds canvas pixel budget')
        const byteSamples = new Uint8Array(size)
        for (let j = 0; j < size; j++) {
          const value = samples[j]
          if (!Number.isInteger(value) || value! < 0 || value! > 255)
            reject(path + '/samples/' + j, 'expected a byte coverage value')
          byteSamples[j] = value!
        }
        return { id, kind, mask: { width: w, height: h, scale, origin, samples: byteSamples, source, errorNote } }
      }
      return reject(path + '/kind', 'expected outline or coverage')
    }
  )
  let work = budget
  function spend(amount = 1) {
    work -= amount
    if (work < 0) reject('/regions', 'outline crossing work exceeds canvas pixel budget')
  }
  const result = sampleTargets(
    {
      count: input.count,
      density: input.density,
      regions,
      unit: 'pixel',
      transform: [1, 0, 0, 1, 0, 0]
    },
    budget,
    () => spend()
  )
  if (result.unplaced) {
    const { requested, placed, reason } = result.unplaced
    reject('', `could not place ${requested} samples: placed ${placed} (${reason})`)
  }
  const queries = new Map(
    regions.map((region): [string, (x: number, y: number) => boolean] => {
      if (region.kind === 'outline') {
        const scan = prepareContourSpans(region.rings, region.fillRule)
        const cost = region.rings.reduce((n, ring) => n + ring.length, 0)
        const rows = new Map<number, readonly Point[]>()
        return [
          region.id,
          (x, y) => {
            let spans = rows.get(y)
            if (!spans) {
              spend(cost)
              const row: Point[] = []
              if (!scan(y, (from, to) => row.push([from, to]))) return false
              spans = row
              rows.set(y, spans)
            }
            let lo = 0
            let hi = spans.length
            while (lo < hi) {
              const mid = Math.floor((lo + hi) / 2)
              if (spans[mid]![1] <= x) lo = mid + 1
              else hi = mid
            }
            return lo < spans.length && spans[lo]![0] <= x
          }
        ]
      }
      if (region.kind !== 'coverage') return reject('/regions', 'expected outline or coverage')
      const { origin, scale, width: cols, height: rows, samples } = region.mask
      return [
        region.id,
        (x, y) => {
          const col = Math.floor((x - origin[0]) * scale)
          const row = Math.floor((y - origin[1]) * scale)
          return col >= 0 && col < cols && row >= 0 && row < rows && samples[row * cols + col]! > 0
        }
      ]
    })
  )
  return result.points.map(({ x, y, regionId }) => {
    const px = Math.floor(x)
    const py = Math.floor(y)
    if (px < 0 || px >= width || py < 0 || py >= height || !queries.get(regionId)?.(px + 0.5, py + 0.5))
      reject(
        '/regions',
        'sample for region ' + JSON.stringify(regionId) + ' cannot be represented at a covered pixel center'
      )
    return { x: px, y: py }
  })
}
