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

export function hasTerrainBandRender(mesh: any): Program | undefined {
  const program = programs.get(mesh.material)
  return program &&
    mesh.material.onBeforeCompile === program.apply &&
    mesh.material.customProgramCacheKey === program.cacheKey
    ? program
    : undefined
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
    for (let i = 0; i < index.count; i += 3) {
      const a = index.getX(i) * 2,
        b = index.getX(i + 1) * 2,
        c = index.getX(i + 2) * 2
      if (
        !covered(
          byStart,
          Math.min(coords[a]!, coords[b]!, coords[c]!),
          Math.max(coords[a]!, coords[b]!, coords[c]!),
          Math.max(coords[a + 1]!, coords[b + 1]!, coords[c + 1]!)
        )
      )
        throw new Error('E_DOMAIN_TERRAIN_SHADING: cannot prove positive band coverage across triangle ' + i / 3)
    }
  }
  geometry.setAttribute(TERRAIN_BAND_COORDINATE, new T.BufferAttribute(coords, 2))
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
  programs.set(material, { key, apply, cacheKey, allowCoarse, usesSlope })
}
