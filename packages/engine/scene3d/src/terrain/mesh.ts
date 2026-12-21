import type { TerrainSpec } from '../scene-doc.ts'
import { buildHeightField, terrainPreparationInput } from './field.ts'

export interface PreparedTerrain {
  heights: number[]
  data: object
}

export function terrainMeshInput(t: TerrainSpec) {
  return { ...terrainPreparationInput(t), size: t.size }
}

export function prepareTerrainMesh(THREE: any, t: ReturnType<typeof terrainMeshInput>): PreparedTerrain {
  const heights = buildHeightField(t)
  const geometry = terrainGridGeometry(THREE, t, heights)
  const data = geometry.toJSON().data
  geometry.dispose()
  return { heights: [...heights], data }
}

// 种子地形和实测高程必须采用同一顶点次序和 b-c 剖分。原种子路径保留原算术顺序。
export function terrainGridGeometry(
  THREE: any,
  t: { segments: number; size: [number, number] },
  heights: Float32Array,
  origin: [number, number] = [-t.size[0] / 2, -t.size[1] / 2]
) {
  const n = t.segments
  // This uses one common source for the visible surface and physical samples.
  const count = (n + 1) * (n + 1)
  const positions = new Float32Array(count * 3)
  for (let iy = 0; iy <= n; iy++) {
    for (let ix = 0; ix <= n; ix++) {
      const i = iy * (n + 1) + ix
      positions[i * 3] = (ix / n) * t.size[0] + origin[0]
      positions[i * 3 + 1] = heights[i] as number
      positions[i * 3 + 2] = (iy / n) * t.size[1] + origin[1]
    }
  }
  const indices = new Uint32Array(n * n * 6)
  let k = 0
  for (let iy = 0; iy < n; iy++) {
    for (let ix = 0; ix < n; ix++) {
      const a = iy * (n + 1) + ix
      const b = a + 1
      const c = a + (n + 1)
      const d = c + 1
      indices[k++] = a
      indices[k++] = c
      indices[k++] = b
      indices[k++] = b
      indices[k++] = c
      indices[k++] = d
    }
  }
  const geometry = new THREE.BufferGeometry()
  geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3))
  geometry.setIndex(new THREE.BufferAttribute(indices, 1))
  geometry.computeVertexNormals()
  return geometry
}

/** Triangle slope in the adopted terrain's local metre frame, reduced to vertex
 * samples by incident triangle area. This does not replace the contact normal:
 * contact still reads the precise hit triangle. */
export function terrainVertexSlopes(geometry: any): Float64Array {
  const vertices = geometry.getAttribute('position')
  const index = geometry.index
  const weights = new Float64Array(vertices.count)
  const slopes = new Float64Array(vertices.count)
  for (let face = 0; face < index.count; face += 3) {
    const a = index.getX(face)
    const b = index.getX(face + 1)
    const c = index.getX(face + 2)
    const abX = vertices.getX(b) - vertices.getX(a)
    const abY = vertices.getY(b) - vertices.getY(a)
    const abZ = vertices.getZ(b) - vertices.getZ(a)
    const acX = vertices.getX(c) - vertices.getX(a)
    const acY = vertices.getY(c) - vertices.getY(a)
    const acZ = vertices.getZ(c) - vertices.getZ(a)
    const x = abY * acZ - abZ * acY
    const y = abZ * acX - abX * acZ
    const z = abX * acY - abY * acX
    const area = Math.hypot(x, y, z)
    if (!Number.isFinite(area) || area === 0)
      throw new Error('E_SCENE_TERRAIN_SHADING: /terrain/triangles/' + face / 3 + ' has no finite normal')
    const weightedSlope = Math.hypot(x, z)
    for (const vertex of [a, b, c]) {
      weights[vertex] = weights[vertex]! + area
      slopes[vertex] = slopes[vertex]! + weightedSlope
    }
  }
  for (let vertex = 0; vertex < slopes.length; vertex++) {
    if (!weights[vertex]) throw new Error('E_SCENE_TERRAIN_SHADING: /terrain/vertices/' + vertex + ' has no triangle')
    slopes[vertex] = slopes[vertex]! / weights[vertex]!
  }
  return slopes
}
