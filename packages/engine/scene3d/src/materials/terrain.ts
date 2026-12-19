import type { SurfaceHit } from '@framegantry/schema/internal/results'
import { RefuseError } from '@framegantry/schema/internal/errors'

type Vector = readonly [number, number, number]
export type TerrainFrame = Readonly<{ origin: Vector; axis: 'y-up'; units: 'm'; transformOwner: 'surface' }>

export type TerrainEdge = 'west' | 'east' | 'north' | 'south'
export interface TerrainMaterial {
  surfaceId: 'terrain'
  frame: TerrainFrame
  /** Vertical metres spanning the three authored color bands. */
  scale: number
  boundaries: Partial<Record<TerrainEdge, string>>
}

type BoundarySource = {
  segments: number
  boundaries: TerrainMaterial['boundaries']
  read(): any
}

const ownedBoundaries = new WeakMap<object, BoundarySource>()

/** Compare actual vertex positions and adopted color attributes on independently adopted, explicitly paired edges. */
export function bindTerrainMaterialBoundary(owner: object, source: BoundarySource) {
  ownedBoundaries.set(owner, source)
  return (edge: TerrainEdge, neighbor: object, neighborEdge: TerrainEdge): void => {
    const other = ownedBoundaries.get(neighbor)
    const left = Object.hasOwn(source.boundaries, edge) ? source.boundaries[edge] : undefined
    const right = other && Object.hasOwn(other.boundaries, neighborEdge) ? other.boundaries[neighborEdge] : undefined
    const path = 'boundaries/' + edge + '/' + neighborEdge
    if (!other || owner === neighbor || !left || left !== right)
      return fail(
        'terrain',
        path,
        'independent adopted edges must declare a shared key (got ' + left + ' and ' + right + ')'
      )
    if (source.segments !== other.segments)
      return fail('terrain', path, 'matching edge sampling is required for ' + left)
    const leftMesh = source.read()
    const rightMesh = other.read()
    function scene(mesh: any) {
      for (let node = mesh.parent; node; node = node.parent) if (node.isScene) return node
      return null
    }
    const adoptedScene = scene(leftMesh)
    if (!adoptedScene || adoptedScene !== scene(rightMesh) || !leftMesh.visible || !rightMesh.visible)
      return fail('terrain', path, 'shared boundary requires both original terrain meshes in the same adopted scene')
    function inward(mesh: any, side: TerrainEdge) {
      const x = side === 'west' ? 1 : side === 'east' ? -1 : 0
      const z = side === 'north' ? 1 : side === 'south' ? -1 : 0
      return mesh.position.clone().set(x, 0, z).transformDirection(mesh.matrixWorld)
    }
    if (!(inward(leftMesh, edge).dot(inward(rightMesh, neighborEdge)) < 0))
      return fail('terrain', path, 'shared edge must have interiors on opposite sides for ' + left)
    const n = source.segments
    function readSamples(mesh: any, side: TerrainEdge) {
      const position = mesh.geometry.getAttribute('position')
      const color = mesh.geometry.getAttribute('color')
      return Array.from({ length: n + 1 }, (_, i) => {
        const j =
          side === 'west' ? i * (n + 1) : side === 'east' ? i * (n + 1) + n : side === 'north' ? i : n * (n + 1) + i
        const point = mesh.position.clone().fromBufferAttribute(position, j).applyMatrix4(mesh.matrixWorld)
        return [point.x, point.y, point.z, color.getX(j), color.getY(j), color.getZ(j)]
      })
    }
    const a = readSamples(leftMesh, edge)
    const b = readSamples(rightMesh, neighborEdge)
    // Allow only arithmetic roundoff from matrix application, not a visual tolerance.
    const close = (x: number, y: number) =>
      Number.isFinite(x) &&
      Number.isFinite(y) &&
      Math.abs(x - y) <= Number.EPSILON * 32 * Math.max(1, Math.abs(x), Math.abs(y))
    const matches = (reverse: boolean) =>
      a.every((sample, i) =>
        sample.every((value, j) =>
          j < 3 ? close(value, b[reverse ? n - i : i]![j]!) : value === b[reverse ? n - i : i]![j]
        )
      )
    if (!matches(false) && !matches(true))
      return fail('terrain', path, 'positions or blended colors disagree on shared key ' + left)
  }
}

type Band = Readonly<{ id: string; fromHeight: number; toHeight: number; maxSlope?: number }>
type Cell = Readonly<{ id: string; chunkKey: string }>
type Coverage = Readonly<{ band: string; at: (world: Vector) => number | null }>

export type TerrainShadingInput = Readonly<{
  surfaceId: string
  frame: TerrainFrame
  mapping: 'planar' | 'triplanar'
  textureScale: number
  bands: readonly Band[]
  cells: readonly Cell[]
  chunkKeys: readonly string[]
  coverage?: readonly Coverage[]
  normalize: boolean
}>

function fail(surface: string, field: string, why: string): never {
  throw new RefuseError('E_DOMAIN_TERRAIN_SHADING', {
    what: 'terrain material ' + surface + '/' + field,
    why,
    alternatives: ['bind the corresponding surface and author an explicit shading range']
  })
}

function validVector(value: Vector) {
  return Array.isArray(value) && value.length === 3 && value.every(Number.isFinite)
}

function sameNormal(normal: Vector, surface: string, cell: string): Vector {
  if (!validVector(normal)) return fail(surface, cell, 'expected a finite hit normal')
  const len = Math.hypot(...normal)
  if (!Number.isFinite(len) || len === 0) return fail(surface, cell, 'hit normal must have direction')
  return [normal[0] / len, normal[1] / len, normal[2] / len]
}

/** Reads the spatial owner's hit without changing it. Coverage callbacks are already bound by the mask owner. */
export function terrainShading(
  { surfaceId, frame, mapping, textureScale, bands, cells, chunkKeys, normalize, coverage = [] }: TerrainShadingInput,
  { hitAt }: { hitAt(cell: Cell): SurfaceHit | null }
) {
  if (
    !surfaceId ||
    !frame ||
    !validVector(frame.origin) ||
    frame.axis !== 'y-up' ||
    frame.units !== 'm' ||
    frame.transformOwner !== 'surface'
  )
    fail(surfaceId, 'frame', 'declare a finite surface origin, Y-up and metres')
  if (!['planar', 'triplanar'].includes(mapping) || !Number.isFinite(textureScale) || textureScale <= 0)
    fail(surfaceId, 'mapping', 'expected a supported mapping and positive finite texture scale')
  const names = new Set<string>()
  for (const band of bands) {
    const extent = band.toHeight - band.fromHeight
    if (
      !band.id ||
      names.has(band.id) ||
      !Number.isFinite(extent) ||
      extent <= 0 ||
      (band.maxSlope !== undefined && (!Number.isFinite(band.maxSlope) || band.maxSlope < 0 || band.maxSlope > 1))
    )
      fail(surfaceId, band.id, 'band requires a unique id, nonempty finite bounds and slope in [0,1]')
    names.add(band.id)
  }
  if (!names.size || typeof normalize !== 'boolean')
    fail(surfaceId, 'bands', 'at least one band and an explicit normalization policy are needed')
  const seenMasks = new Set()
  for (const mask of coverage) {
    if (!names.has(mask.band) || seenMasks.has(mask.band) || typeof mask.at !== 'function')
      fail(surfaceId, 'coverage/' + mask.band, 'bind one coverage reader to its registered band')
    seenMasks.add(mask.band)
  }
  const keys = new Set(chunkKeys)
  const requested = new Set(cells.map(({ chunkKey }) => chunkKey))
  if (
    keys.size !== chunkKeys.length ||
    keys.has('') ||
    requested.size !== keys.size ||
    chunkKeys.some((key) => !requested.has(key))
  )
    fail(
      surfaceId,
      'chunks',
      'declared ' + JSON.stringify(chunkKeys) + ' do not match sampled ' + JSON.stringify([...requested])
    )
  const seen = new Set<string>()
  const weights: { cell: string; chunkKey: string; band: string; weight: number }[] = []
  const samples: { cell: string; chunkKey: string; mappingWeights: Vector; local: Vector }[] = []
  const masks = new Map(coverage.map((mask) => [mask.band, mask.at]))
  for (const cell of cells) {
    const path = cell.chunkKey + '/' + cell.id
    const key = JSON.stringify([cell.chunkKey, cell.id])
    if (!cell.id || seen.has(key)) fail(surfaceId, path, 'sample key must be distinct within the chunk')
    seen.add(key)
    const hit = hitAt(cell)
    if (!hit || hit.surfaceId !== surfaceId || !validVector(hit.worldPoint))
      fail(surfaceId, path, 'no valid hit on bound surface (got ' + (hit?.surfaceId ?? 'none') + ')')
    const normal = sameNormal(hit.worldNormal, surfaceId, path)
    const origin = frame.origin
    const [x, y, z] = hit.worldPoint
    const height = y - origin[1]
    const local: Vector = [(x - origin[0]) / textureScale, height / textureScale, (z - origin[2]) / textureScale]
    if (!validVector(local)) fail(surfaceId, path, 'mapping coordinates exceed finite range')
    const slope = Math.hypot(normal[0], normal[2])
    const row = bands.map((band) => {
      if (height < band.fromHeight || height >= band.toHeight || (band.maxSlope !== undefined && slope > band.maxSlope))
        return 0
      const fraction = (height - band.fromHeight) / (band.toHeight - band.fromHeight)
      const ramp = 1 - Math.abs(2 * fraction - 1)
      const mask = masks.get(band.id)
      if (!mask) return ramp
      const amount = mask(hit.worldPoint as Vector)
      if (amount === null) return 0
      if (!Number.isFinite(amount) || amount < 0 || amount > 1)
        fail(surfaceId, path + '/' + band.id, 'invalid coverage')
      return ramp * amount
    })
    const sum = row.reduce((a, b) => a + b, 0)
    if (!Number.isFinite(sum) || sum <= 0 || (!normalize && Math.abs(sum - 1) > Number.EPSILON * row.length))
      fail(surfaceId, path, 'expected a nonempty ' + (normalize ? 'band set' : 'unit weight sum') + ', got ' + sum)
    bands.forEach(({ id }, i) =>
      weights.push({ cell: cell.id, chunkKey: cell.chunkKey, band: id, weight: row[i]! / (normalize ? sum : 1) })
    )
    let mappingWeights: Vector = [0, 1, 0]
    if (mapping === 'triplanar') {
      const [nx, ny, nz] = sameNormal(hit.worldNormalSmooth, surfaceId, path + '/worldNormalSmooth')
      const x = Math.abs(nx)
      const y = Math.abs(ny)
      const z = Math.abs(nz)
      const total = x + y + z
      mappingWeights = [x / total, y / total, z / total]
    }
    samples.push({ cell: cell.id, chunkKey: cell.chunkKey, mappingWeights, local })
  }
  return { surfaceId, weights, mapping, alignedChunks: [...chunkKeys], samples }
}

/** The existing three-color look: resolve the exact ordered Three linear operations in one material owner. */
export function terrainVertexColors(
  heights: Float32Array,
  slopes: Float64Array,
  heightScale: number,
  palette: readonly [any, any, any],
  color: any,
  material?: TerrainMaterial
): Float32Array {
  const [low, mid, high] = palette
  const colors = new Float32Array(heights.length * 3)
  const representedHeight = Math.fround(heightScale)
  for (let i = 0; i < heights.length; i++) {
    const level = material
      ? Math.min(1, Math.max(0, (heights[i]! - material.frame.origin[1]) / material.scale))
      : heights[i]! / (representedHeight || 1)
    if (level < 0.5) color.copy(low).lerp(mid, level / 0.5)
    else color.copy(mid).lerp(high, (level - 0.5) / 0.5)
    color.lerp(low, slopes[i]! * 0.45)
    colors[i * 3] = color.r
    colors[i * 3 + 1] = color.g
    colors[i * 3 + 2] = color.b
  }
  return colors
}
