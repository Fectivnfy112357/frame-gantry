import { terrainVertexSlopes } from '../terrain/mesh.ts'

export const TERRAIN_BAND_COORDINATE = 'fgTerrainBandCoordinate'

type LinearBand = {
  fromHeight: number
  toHeight: number
  maxSlope?: number
  color: { r: number; g: number; b: number }
}
type Shader = { vertexShader: string; fragmentShader: string }
type Program = {
  key: string
  apply: (shader: Shader) => void
  cacheKey: () => string
  allowCoarse: boolean
  usesSlope: boolean
}
const programs = new WeakMap<object, Program>()

const boundGeometry = new WeakMap<object, { program: Program; coordinate: object; version: number }>()

export function hasTerrainBandRender(mesh: any): Program | undefined {
  const program = programs.get(mesh?.material)
  const binding = boundGeometry.get(mesh?.geometry)
  const coordinate = mesh?.geometry?.getAttribute?.(TERRAIN_BAND_COORDINATE)
  return program &&
    binding?.program === program &&
    binding.coordinate === coordinate &&
    coordinate.version === binding.version &&
    coordinate.itemSize === 2 &&
    coordinate.count === mesh.geometry.getAttribute('position')?.count &&
    mesh.material.onBeforeCompile === program.apply &&
    mesh.material.customProgramCacheKey === program.cacheKey
    ? program
    : undefined
}

/** The tile adaptor explicitly copies the selected vertices' render data. */
export function bindTerrainBandTile(source: any, geometry: any) {
  const program = hasTerrainBandRender(source)
  const coordinate = geometry.getAttribute(TERRAIN_BAND_COORDINATE)
  if (!program || !coordinate) throw new Error('E_DOMAIN_TERRAIN_SHADING: invalid terrain tile color source')
  boundGeometry.set(geometry, { program, coordinate, version: coordinate.version })
}

function covered(
  byStart: readonly { from: number; to: number; slope: number }[],
  lo: number,
  hi: number,
  maxSlope: number
) {
  let end = lo
  for (const { from, to, slope } of byStart) {
    if (from >= end) break // Endpoints have zero weight; touching intervals do not bridge a hole.
    if (slope >= maxSlope && to > end) end = to
    if (end > hi) return true
  }
  return false
}

type BandLimit = { from: number; to: number; slope: number }
type Coordinate = readonly [height: number, slope: number]

/** The greatest eligible slope is constant between height boundaries. At an
 * exact boundary its value excludes both starting and ending bands. */
function heightLimits(byStart: readonly BandLimit[]) {
  const heights = [...new Set(byStart.flatMap(({ from, to }) => [from, to]))].sort((a, b) => a - b)
  const heap: BandLimit[] = []
  function push(band: BandLimit) {
    let i = heap.length
    heap.push(band)
    while (i > 0) {
      const parent = (i - 1) >>> 1
      if (heap[parent]!.slope >= band.slope) break
      heap[i] = heap[parent]!
      i = parent
    }
    heap[i] = band
  }
  function pop() {
    const last = heap.pop()!
    if (!heap.length) return
    let i = 0
    while (2 * i + 1 < heap.length) {
      let child = 2 * i + 1
      if (child + 1 < heap.length && heap[child + 1]!.slope > heap[child]!.slope) child++
      if (heap[child]!.slope <= last.slope) break
      heap[i] = heap[child]!
      i = child
    }
    heap[i] = last
  }
  let next = 0
  return heights.map((height) => {
    while (heap.length && heap[0]!.to <= height) pop()
    const at = heap[0]?.slope ?? -Infinity
    while (byStart[next]?.from === height) push(byStart[next++]!)
    return { height, at, after: heap[0]?.slope ?? -Infinity }
  })
}

function coversTriangle(limits: ReturnType<typeof heightLimits>, points: readonly Coordinate[]) {
  const low = Math.min(...points.map(([height]) => height))
  const high = Math.max(...points.map(([height]) => height))
  let first = 0,
    end = limits.length
  while (first < end) {
    const mid = (first + end) >>> 1
    if (limits[mid]!.height < low) first = mid + 1
    else end = mid
  }

  // At a height cut the triangle's vertices and edge intersections are the
  // only possible slope extrema in (height, slope) space.
  function highestAt(height: number) {
    let maximum = -Infinity
    for (let i = 0; i < 3; i++) {
      const [a, sa] = points[i]!
      const [b, sb] = points[(i + 1) % 3]!
      if (a === height) maximum = Math.max(maximum, sa)
      if ((a < height && height < b) || (b < height && height < a))
        maximum = Math.max(maximum, sa + ((height - a) / (b - a)) * (sb - sa))
    }
    return maximum
  }

  let h = low
  let max = highestAt(h)
  let right = limits[first - 1]?.after ?? -Infinity
  for (let i = first; i < limits.length && limits[i]!.height <= high; i++) {
    const cut = limits[i]!
    const nextMax = cut.height === h ? max : highestAt(cut.height)
    if (h < cut.height && !inside(h, cut.height, max, nextMax, right)) return false
    if (nextMax > cut.at) return false
    h = cut.height
    max = nextMax
    right = cut.after
    if (h === high) return true
  }
  return inside(h, high, max, highestAt(high), right)

  function inside(start: number, stop: number, atStart: number, atStop: number, allowed: number) {
    // The bound on an open strip applies to its limits by continuity. The
    // separate exact-cut check is still required because its band set differs.
    return (
      atStart <= allowed &&
      atStop <= allowed &&
      points.every(([height, slope]) => height <= start || height >= stop || slope <= allowed)
    )
  }
}

/** A color-only extension; the standard Three pipeline still owns lighting, shadow and depth. */
export function bindTerrainBandRender(
  T: any,
  geometry: any,
  material: any,
  frameY: number,
  scale: number,
  bands: readonly LinearBand[]
) {
  const position = geometry.getAttribute('position')
  const slopes = terrainVertexSlopes(geometry)
  const coords = new Float32Array(position.count * 2)
  const f32 = Math.fround
  const compiled = bands.map(({ fromHeight, toHeight, maxSlope, color: { r, g, b } }) => ({
    from: f32(fromHeight),
    to: f32(toHeight),
    slope: f32(maxSlope ?? 1),
    color: [f32(r), f32(g), f32(b)]
  }))
  if (
    compiled.some(
      ({ from, to, slope, color }) =>
        ![from, to, slope, ...color, f32(to - from)].every(Number.isFinite) || !(to > from)
    )
  )
    throw new Error('E_DOMAIN_TERRAIN_SHADING: material bands exceed native float precision')

  let low = Infinity,
    high = -Infinity,
    steepest = 0
  for (let i = 0; i < position.count; i++) {
    const h = f32((position.getY(i) - frameY) / scale)
    const s = f32(slopes[i]!)
    if (!Number.isFinite(h) || !Number.isFinite(s))
      throw new Error('E_DOMAIN_TERRAIN_SHADING: terrain coordinates exceed native float precision')
    coords[2 * i] = h
    coords[2 * i + 1] = s
    low = Math.min(low, h)
    high = Math.max(high, h)
    steepest = Math.max(steepest, s)
  }
  const byStart = [...compiled].sort((a, b) => a.from - b.from)
  // A common envelope also proves any valid coarsening; otherwise retain the
  // native triangles so a view-driven simplification cannot open a color hole.
  const allowCoarse = covered(byStart, low, high, steepest)
  if (!allowCoarse) {
    const index = geometry.index
    const limits = heightLimits(byStart)
    const coordinateAt = (index: number): Coordinate => [coords[index * 2]!, coords[index * 2 + 1]!]
    for (let i = 0; i < index.count; i += 3) {
      const points = [coordinateAt(index.getX(i)), coordinateAt(index.getX(i + 1)), coordinateAt(index.getX(i + 2))]
      if (!coversTriangle(limits, points))
        throw new Error('E_DOMAIN_TERRAIN_SHADING: cannot prove positive band coverage across triangle ' + i / 3)
    }
  }
  const coordinate = new T.BufferAttribute(coords, 2)
  geometry.setAttribute(TERRAIN_BAND_COORDINATE, coordinate)
  const usesSlope = compiled.some(({ slope }) => slope < 1)
  const gl = (x: number) => {
    const value = x.toString()
    return /[.e]/i.test(value) ? value : value + '.0'
  }
  const logic = compiled
    .map(
      ({ from, to, slope, color }) =>
        `if (fgHeight > ${gl(from)} && fgHeight < ${gl(to)} && fgSlope <= ${gl(slope)}) {
      float w = 2.0 * (min(fgHeight - ${gl(from)}, ${gl(to)} - fgHeight) / ${gl(f32(to - from))});
      fgRgb += w * vec3(${color.map(gl).join(', ')});
      fgWeight += w;
    }`
    )
    .join('\n')
  const key = 'framegantry:terrain-bands/' + JSON.stringify(compiled)
  const patch = (source: string, anchor: string, replacement: string) => {
    if (source.split(anchor).length !== 2)
      throw new Error('E_DOMAIN_TERRAIN_SHADING: missing native material color anchor ' + anchor)
    return source.replace(anchor, replacement)
  }
  const apply = (shader: Shader) => {
    shader.vertexShader =
      'attribute vec2 ' +
      TERRAIN_BAND_COORDINATE +
      ';\nvarying vec2 fgTerrainBand;\n' +
      patch(
        shader.vertexShader,
        '#include <color_vertex>',
        '#include <color_vertex>\nfgTerrainBand = ' + TERRAIN_BAND_COORDINATE + ';'
      )
    shader.fragmentShader =
      'varying vec2 fgTerrainBand;\n' +
      patch(
        shader.fragmentShader,
        '#include <color_fragment>',
        `
        float fgHeight = fgTerrainBand.x;
        float fgSlope = fgTerrainBand.y;
        vec3 fgRgb = vec3(0.0);
        float fgWeight = 0.0;
        ${logic}
        diffuseColor.rgb *= fgRgb / fgWeight;
      `
      )
  }
  material.onBeforeCompile = apply
  const cacheKey = () => key
  material.customProgramCacheKey = cacheKey
  const program = { key, apply, cacheKey, allowCoarse, usesSlope }
  programs.set(material, program)
  boundGeometry.set(geometry, { program, coordinate, version: coordinate.version })
}
