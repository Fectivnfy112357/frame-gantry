import test from 'node:test'
import assert from 'node:assert/strict'
import * as THREE from 'three'
import type { SurfaceHit } from '@framegantry/schema/internal/results'
import {
  terrainShading,
  shadeTerrainGeometry,
  type TerrainShadingInput
} from '../../../packages/engine/scene3d/src/materials/terrain.ts'

const base: TerrainShadingInput = {
  surfaceId: 'upper',
  frame: { origin: [1, 1, 1], axis: 'y-up', units: 'm', transformOwner: 'surface' },
  mapping: 'triplanar',
  textureScale: 2,
  bands: [
    { id: 'earth', fromHeight: -2, toHeight: 3 },
    { id: 'rock', fromHeight: 0, toHeight: 4, maxSlope: 0.9 }
  ],
  cells: [
    { id: 'seam', chunkKey: 'east' },
    { id: 'seam', chunkKey: 'west' }
  ],
  chunkKeys: ['west', 'east'],
  normalize: true
}
const hit: SurfaceHit = {
  surfaceId: 'upper',
  faceId: 0,
  worldPoint: [3, 2, 5],
  worldNormal: [1, 1, 0],
  worldNormalSmooth: [0, 1, 0],
  distance: 1
}

test('same XZ hit on different layer rejects; matched chunks and declared coordinates agree', () => {
  const before = structuredClone(hit)
  const out = terrainShading(base, { hitAt: () => hit })
  assert.deepEqual(hit, before)
  assert.deepEqual(
    out.samples.map((v) => v.local),
    [
      [1, 0.5, 2],
      [1, 0.5, 2]
    ]
  )
  assert.deepEqual(
    out.samples.map((v) => v.mappingWeights),
    [
      [0, 1, 0],
      [0, 1, 0]
    ]
  )
  assert.deepEqual(
    out.weights.slice(0, 2).map((v) => v.weight),
    out.weights.slice(2).map((v) => v.weight)
  )
  assert.deepEqual(out.alignedChunks, ['west', 'east'])
  assert.throws(
    () => terrainShading(base, { hitAt: () => ({ ...hit, surfaceId: 'lower', worldPoint: [3, 0, 5] }) }),
    /upper\/east\/seam.*lower/
  )
  assert.throws(
    () => terrainShading({ ...base, chunkKeys: ['east', 'other'] }, { hitAt: () => hit }),
    /chunks.*other.*west/
  )
  assert.throws(() => terrainShading({ ...base, frame: undefined as never }, { hitAt: () => hit }), /upper\/frame/)
  assert.throws(() => terrainShading({ ...base, normalize: false }, { hitAt: () => hit }), /unit weight sum/)
})

test('slope cutoffs use the geometric normal, while mapping uses the smooth normal', () => {
  const input = { ...base, bands: [base.bands[0]!, { ...base.bands[1]!, maxSlope: 0.5 }] }
  const result = terrainShading(input, { hitAt: () => hit })
  assert.deepEqual(
    result.weights.map((w) => w.weight),
    [1, 0, 1, 0]
  )
  const changed = terrainShading(input, {
    hitAt: () => ({ ...hit, worldNormalSmooth: [1, 1, 0] })
  })
  assert.deepEqual(changed.weights, result.weights)
  assert.deepEqual(changed.samples[0]!.mappingWeights, [0.5, 0.5, 0])
})

test('actual height and bound coverage change weights without changing hit or neighbouring dry chunk definition', () => {
  function atHeight(height: number) {
    return terrainShading(base, { hitAt: () => ({ ...hit, worldPoint: [3, height + 1, 5] }) }).weights[1]!.weight
  }
  assert.notEqual(atHeight(0.5), atHeight(2))
  const shaded = terrainShading(
    { ...base, coverage: [{ band: 'rock', at: ([x]) => (x < 3 ? 1 : 0) }] },
    {
      hitAt: ({ chunkKey }) => (chunkKey === 'east' ? hit : { ...hit, worldPoint: [2, 2, 5] })
    }
  )
  assert.equal(shaded.weights[1]!.weight, 0)
  assert.ok(shaded.weights[3]!.weight > 0)
  assert.throws(
    () => terrainShading({ ...base, coverage: [{ band: 'absent', at: () => 1 }] }, { hitAt: () => hit }),
    /coverage\/absent/
  )
})

test('scene palette composes the fixed sequence in linear Three colors without mutating its palette', () => {
  const low = new THREE.Color(0, 0, 0)
  const mid = new THREE.Color(1, 0.5, 0)
  const high = new THREE.Color(1, 1, 1)
  const heights = new Float32Array([0, 0.25, 0.75, 0.5])
  const mesh = new THREE.BufferGeometry()
  mesh.setAttribute('position', new THREE.Float32BufferAttribute([0, 0, 0, 0, 0.25, 1, 0, 0.75, 0, 0, 0.5, 1], 3))
  mesh.setIndex([0, 1, 2, 1, 3, 2])
  const got = shadeTerrainGeometry(mesh, heights, 1, { palette: [low, mid, high], scratch: new THREE.Color() })
  mesh.dispose()
  assert.deepEqual([...got], [0, 0, 0, 0.275, 0.1375, 0, 0.55, 0.4125, 0.275, 0.55, 0.275, 0].map(Math.fround))
  assert.deepEqual([...heights], [0, 0.25, 0.75, 0.5])
  assert.deepEqual(mid.toArray(), [1, 0.5, 0])
})
