import type { TerrainSpec } from '../scene-doc.ts'
import { buildHeightField, terrainPreparationInput } from './field.ts'

export interface PreparedTerrain {
  heights: number[]
  data: object
  // Pure material weights; the actual theme still owns color values.
  bands: number[]
}

export function terrainMeshInput(t: TerrainSpec) {
  return { ...terrainPreparationInput(t), size: t.size }
}

export function prepareTerrainMesh(THREE: any, t: ReturnType<typeof terrainMeshInput>): PreparedTerrain {
  const heights = buildHeightField(t)
  const n = t.segments
  // This uses one common source for the visible surface and physical samples.
  const count = (n + 1) * (n + 1)
  const positions = new Float32Array(count * 3)
  for (let iy = 0; iy <= n; iy++) {
    for (let ix = 0; ix <= n; ix++) {
      const i = iy * (n + 1) + ix
      positions[i * 3] = (ix / n) * t.size[0] - t.size[0] / 2
      positions[i * 3 + 1] = heights[i] as number
      positions[i * 3 + 2] = (iy / n) * t.size[1] - t.size[1] / 2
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
  const bands: number[] = []
  const representedHeight = Math.fround(t.heightScale)
  for (let iy = 0; iy <= n; iy++) {
    for (let ix = 0; ix <= n; ix++) {
      const i = iy * (n + 1) + ix
      const h = heights[i]!
      const ups = iy > 0 ? heights[i - (n + 1)]! : h
      const downs = iy < n ? heights[i + (n + 1)]! : h
      const lefts = ix > 0 ? heights[i - 1]! : h
      const rights = ix < n ? heights[i + 1]! : h
      const slope = Math.min(
        1,
        (Math.abs(h - ups) + Math.abs(h - downs) + Math.abs(h - lefts) + Math.abs(h - rights)) /
          (representedHeight * 0.5 || 1)
      )
      bands.push(h / (representedHeight || 1), slope * 0.45)
    }
  }
  const data = geometry.toJSON().data
  geometry.dispose()
  return { heights: [...heights], bands, data }
}
