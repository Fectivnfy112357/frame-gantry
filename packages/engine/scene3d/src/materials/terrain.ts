import type { SurfaceHit } from '@framegantry/schema/internal/results'
import { RefuseError } from '@framegantry/schema/internal/errors'
import { terrainVertexSlopes } from '../terrain/mesh.ts'
import { hasTerrainBandRender, TERRAIN_BAND_COORDINATE } from './terrain-band-render.ts'

type Vector = readonly [number, number, number]
export type TerrainFrame = Readonly<{ origin: Vector; axis: 'y-up'; units: 'm'; transformOwner: 'surface' }>

export type TerrainEdge = 'west' | 'east' | 'north' | 'south'
export interface TerrainMaterial {
  surfaceId: 'terrain'
  frame: TerrainFrame
  /** Vertical metres spanning the three authored color bands. */
  scale: number
  boundaries: Partial<Record<TerrainEdge, string>>
  /** Tent-band bounds in units of scale above the surface origin. */
  bands?: readonly TerrainColorBand[]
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
    const leftMesh = source.read()
    const rightMesh = other.read()
    const program = hasTerrainBandRender(leftMesh)
    if (program?.key !== hasTerrainBandRender(rightMesh)?.key)
      return fail('terrain', path, 'programmatic blended colors disagree on shared key ' + left)
    function visibleScene(mesh: any) {
      let scene: any = null
      for (let node = mesh; node; node = node.parent) {
        if (!node.visible) return null
        if (node.isScene && !scene) scene = node
      }
      return scene
    }
    const adoptedScene = visibleScene(leftMesh)
    if (!adoptedScene || adoptedScene !== visibleScene(rightMesh))
      return fail('terrain', path, 'shared boundary requires visible ancestry in the same adopted scene')
    // Independent chunks can resolve the same theme token differently.
    // Matching vertex colors do not prove continuity of these bound channels.
    const materialField = (mesh: any, field: 'roughness' | 'metalness'): number | undefined => {
      const material = mesh.material
      if (Array.isArray(material) || !material?.isMeshStandardMaterial || !material.vertexColors) return undefined
      const value = material[field]
      return Number.isFinite(value) ? value : undefined
    }
    for (const field of ['roughness', 'metalness'] as const) {
      const a = materialField(leftMesh, field)
      const b = materialField(rightMesh, field)
      if (a === undefined || b === undefined || a !== b)
        return fail('terrain', path + '/' + field, 'adopted material channels disagree on shared key ' + left)
    }
    function horizontal(mesh: any, x: number, z: number) {
      const m = mesh.matrixWorld.elements
      return mesh.position.clone().set(m[0] * x + m[8] * z, m[1] * x + m[9] * z, m[2] * x + m[10] * z)
    }
    function edgeAxes(mesh: any, side: TerrainEdge) {
      const x = side === 'west' ? 1 : side === 'east' ? -1 : 0
      const z = side === 'north' ? 1 : side === 'south' ? -1 : 0
      const tangent = horizontal(mesh, Math.abs(z), Math.abs(x))
      const inward = horizontal(mesh, x, z)
      const length = Math.hypot(tangent.x, tangent.y, tangent.z)
      if (!(Number.isFinite(length) && length > 0)) return null
      tangent.multiplyScalar(1 / length)
      // A shear along the edge does not move the interior to the other side.
      const transverse = inward.clone().addScaledVector(tangent, -inward.dot(tangent))
      if (!(transverse.length() > inward.length() * Number.EPSILON * 32)) return null
      return { tangent, transverse: transverse.normalize() }
    }
    const leftAxes = edgeAxes(leftMesh, edge)
    const rightAxes = edgeAxes(rightMesh, neighborEdge)
    if (
      !leftAxes ||
      !rightAxes ||
      !(1 - Math.abs(leftAxes.tangent.dot(rightAxes.tangent)) <= Number.EPSILON * 32) ||
      !(leftAxes.transverse.dot(rightAxes.transverse) < -Number.EPSILON * 32)
    )
      return fail('terrain', path, 'shared edge must have interiors on opposite sides for ' + left)
    const leftOrigin = leftMesh.matrixWorld.elements.slice(12, 15)
    const rightOrigin = rightMesh.matrixWorld.elements.slice(12, 15)
    const originDelta: number[] = leftOrigin.map((value: number, i: number) => value - rightOrigin[i])
    type Knot = { t: number; values: number[] }
    function readSamples(mesh: any, side: TerrainEdge, n: number): Knot[] | null {
      const position = mesh.geometry.getAttribute('position')
      const color = mesh.geometry.getAttribute('color')
      const bandCoordinate = program && mesh.geometry.getAttribute(TERRAIN_BAND_COORDINATE)
      if (program && !bandCoordinate) return null
      const index = (i: number) =>
        side === 'west' ? i * (n + 1) : side === 'east' ? i * (n + 1) + n : side === 'north' ? i : n * (n + 1) + i
      const m = mesh.matrixWorld.elements
      function sample(j: number): number[] {
        const x = position.getX(j)
        const y = position.getY(j)
        const z = position.getZ(j)
        const row = (axis: number) => m[axis] * x + m[4 + axis] * y + m[8 + axis] * z
        return [
          row(0),
          row(1),
          row(2),
          color.getX(j),
          color.getY(j),
          color.getZ(j),
          ...(bandCoordinate ? [bandCoordinate.getX(j), ...(program?.usesSlope ? [bandCoordinate.getY(j)] : [])] : [])
        ]
      }
      const first = sample(index(0))
      const last = sample(index(n))
      const { x, y, z } = leftAxes!.tangent
      const along = (v: number[]) => (v[0]! - first[0]!) * x + (v[1]! - first[1]!) * y + (v[2]! - first[2]!) * z
      const span = along(last)
      if (!Number.isFinite(span) || span === 0) return null
      const out: Knot[] = []
      for (let i = 0; i <= n; i++) {
        const values = i === 0 ? first : i === n ? last : sample(index(i))
        const t = i === 0 ? 0 : along(values) / span
        if (!values.every(Number.isFinite) || !Number.isFinite(t) || (i > 0 && !(t > out[i - 1]!.t))) return null
        out.push({ t, values })
      }
      return out
    }
    const a = readSamples(leftMesh, edge, source.segments)
    const b = readSamples(rightMesh, neighborEdge, other.segments)
    if (!a || !b) return fail('terrain', path, 'cannot compare malformed edge samples on shared key ' + left)
    // No roundoff budget grows with the common translation of the scene.
    const equal = (x: number, y: number, translation = 0) =>
      Number.isFinite(translation) &&
      Math.abs(translation + (x - y)) <= Number.EPSILON * 32 * Math.max(Math.abs(translation), Math.abs(x), Math.abs(y))
    function matches(reverse: boolean): boolean {
      const rightAt = (index: number) => {
        const knot = b![reverse ? b!.length - 1 - index : index]!
        return reverse ? { t: 1 - knot.t, values: knot.values } : knot
      }
      const compare = (x: Knot, y: Knot, next: Knot | undefined, swap: boolean) => {
        const blend = x.t === y.t ? 0 : (x.t - y.t) / (next!.t - y.t)
        return x.values.every((value, axis) => {
          const peer = blend === 0 ? y.values[axis]! : (1 - blend) * y.values[axis]! + blend * next!.values[axis]!
          if (axis >= 3 && blend === 0) return value === peer
          return equal(value, peer, axis < 3 ? (swap ? -originDelta[axis]! : originDelta[axis]!) : 0)
        })
      }
      // The difference of two piecewise-linear edges is linear between
      // consecutive knots of their union. Check each breakpoint in O(A+B).
      let i = 0
      let j = 0
      while (i < a!.length && j < b!.length) {
        const x = a![i]!
        const y = rightAt(j)
        if (x.t === y.t) {
          if (!compare(x, y, undefined, false)) return false
          i++
          j++
        } else if (x.t < y.t) {
          if (j === 0 || !compare(x, rightAt(j - 1), y, false)) return false
          i++
        } else {
          if (i === 0 || !compare(y, a![i - 1]!, x, true)) return false
          j++
        }
      }
      return i === a!.length && j === b!.length
    }
    const first = a[0]!.values
    const sameFirst = first.slice(0, 3).every((v, axis) => equal(v, b[0]!.values[axis]!, originDelta[axis]!))
    const reverseFirst = first
      .slice(0, 3)
      .every((v, axis) => equal(v, b[b.length - 1]!.values[axis]!, originDelta[axis]!))
    // Unambiguous orientation only: no second pass or pairwise matching.
    if (sameFirst === reverseFirst || !matches(reverseFirst))
      return fail('terrain', path, 'positions or blended colors disagree on shared key ' + left)
  }
}

type Band = Readonly<{ id: string; fromHeight: number; toHeight: number; maxSlope?: number }>
export type TerrainColorBand = Band & Readonly<{ color: string }>
type LinearColor = Readonly<{ r: number; g: number; b: number }>
type TerrainProfile =
  | Readonly<{ palette: readonly [any, any, any]; scratch: any }>
  | Readonly<{ bands: readonly (Band & { color: LinearColor })[] }>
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

/** Bind both vertex palettes and hit-based profiles to the same surface-local metre frame. */
function terrainFrameOf(surfaceId: string, frame: TerrainFrame) {
  if (
    !surfaceId ||
    !frame ||
    !validVector(frame.origin) ||
    frame.axis !== 'y-up' ||
    frame.units !== 'm' ||
    frame.transformOwner !== 'surface'
  )
    fail(surfaceId, 'frame', 'declare a finite surface origin, Y-up and metres')
  const [ox, oy, oz] = frame.origin
  return {
    heightAt: (y: number) => y - oy,
    mappingAt: ([x, y, z]: Vector, scale: number): Vector => [(x - ox) / scale, (y - oy) / scale, (z - oz) / scale]
  }
}

/** One tent profile for hit-based samples and every rendered vertex. */
function bandWeights(
  bands: readonly Band[],
  height: number,
  slope: number,
  row: Float64Array,
  coverage?: (band: Band) => number
): number {
  let sum = 0
  for (let i = 0; i < bands.length; i++) {
    const band = bands[i]!
    if (height < band.fromHeight || height >= band.toHeight || (band.maxSlope !== undefined && slope > band.maxSlope)) {
      row[i] = 0
      continue
    }
    const fraction = (height - band.fromHeight) / (band.toHeight - band.fromHeight)
    const ramp = 1 - Math.abs(2 * fraction - 1)
    const weight = coverage ? ramp * coverage(band) : ramp
    row[i] = weight
    sum += weight
  }
  return sum
}

/** Reads the spatial owner's hit without changing it. Coverage callbacks are already bound by the mask owner. */
export function terrainShading(
  { surfaceId, frame, mapping, textureScale, bands, cells, chunkKeys, normalize, coverage = [] }: TerrainShadingInput,
  { hitAt }: { hitAt(cell: Cell): SurfaceHit | null }
) {
  const coordinates = terrainFrameOf(surfaceId, frame)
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
  const row = new Float64Array(bands.length)
  for (const cell of cells) {
    const path = cell.chunkKey + '/' + cell.id
    const key = JSON.stringify([cell.chunkKey, cell.id])
    if (!cell.id || seen.has(key)) fail(surfaceId, path, 'sample key must be distinct within the chunk')
    seen.add(key)
    const hit = hitAt(cell)
    if (!hit || hit.surfaceId !== surfaceId || !validVector(hit.worldPoint))
      fail(surfaceId, path, 'no valid hit on bound surface (got ' + (hit?.surfaceId ?? 'none') + ')')
    const normal = sameNormal(hit.worldNormal, surfaceId, path)
    const height = coordinates.heightAt(hit.worldPoint[1])
    const local = coordinates.mappingAt(hit.worldPoint as Vector, textureScale)
    if (!validVector(local)) fail(surfaceId, path, 'mapping coordinates exceed finite range')
    const slope = Math.hypot(normal[0], normal[2])
    const sum = bandWeights(
      bands,
      height,
      slope,
      row,
      masks.size
        ? (band) => {
            const mask = masks.get(band.id)
            if (!mask) return 1
            const amount = mask(hit.worldPoint as Vector)
            if (amount === null) return 0
            if (!Number.isFinite(amount) || amount < 0 || amount > 1)
              fail(surfaceId, path + '/' + band.id, 'invalid coverage')
            return amount
          }
        : undefined
    )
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

/** Shade only the adopted vertices, without changing physical contact. */
export function shadeTerrainGeometry(
  geometry: Parameters<typeof terrainVertexSlopes>[0],
  heights: Float32Array,
  heightScale: number,
  profile: TerrainProfile,
  material?: TerrainMaterial
): Float32Array {
  const vertices = geometry.getAttribute('position')
  if (!vertices || vertices.itemSize !== 3 || vertices.count !== heights.length)
    fail('terrain', 'positions', 'adopted vertices and physical height field must have the same sample count')
  for (let i = 0; i < heights.length; i++) {
    const y = vertices.getY(i)
    if (!Number.isFinite(y) || y !== heights[i])
      fail('terrain', 'positions/' + i, 'adopted vertex height disagrees with the physical height sample')
  }
  const slopes = terrainVertexSlopes(geometry)
  const coordinates = material && terrainFrameOf(material.surfaceId, material.frame)
  const colors = new Float32Array(heights.length * 3)
  if ('bands' in profile) {
    if (!material || !coordinates || !profile.bands.length)
      fail('terrain', 'bands', 'programmatic shading needs its own surface frame and bands')
    const row = new Float64Array(profile.bands.length)
    for (let i = 0; i < heights.length; i++) {
      const height = coordinates.heightAt(vertices.getY(i)) / material.scale
      const sum = bandWeights(profile.bands, height, slopes[i]!, row)
      if (!Number.isFinite(height) || !Number.isFinite(sum) || sum <= 0)
        fail('terrain', 'bands/vertices/' + i, 'no positive weight on the adopted vertex')
      let r = 0
      let g = 0
      let b = 0
      for (let j = 0; j < row.length; j++) {
        const weight = row[j]! / sum
        const color = profile.bands[j]!.color
        r += color.r * weight
        g += color.g * weight
        b += color.b * weight
      }
      colors[i * 3] = r
      colors[i * 3 + 1] = g
      colors[i * 3 + 2] = b
    }
    return colors
  }
  const {
    palette: [low, mid, high],
    scratch: color
  } = profile
  const representedHeight = Math.fround(heightScale)
  for (let i = 0; i < heights.length; i++) {
    const y = vertices.getY(i)
    const level =
      material && coordinates
        ? Math.min(1, Math.max(0, coordinates.heightAt(y) / material.scale))
        : y / (representedHeight || 1)
    if (level < 0.5) color.copy(low).lerp(mid, level / 0.5)
    else color.copy(mid).lerp(high, (level - 0.5) / 0.5)
    color.lerp(low, slopes[i]! * 0.45)
    colors[i * 3] = color.r
    colors[i * 3 + 1] = color.g
    colors[i * 3 + 2] = color.b
  }
  return colors
}
