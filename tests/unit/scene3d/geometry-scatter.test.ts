import test from 'node:test'
import assert from 'node:assert/strict'
import * as T from 'three'
import type { Vec3 } from '@framegantry/schema'
import { arrayOf } from '../../../packages/engine/scene3d/src/geometry/array.ts'
import { scatterOn, type ScatterSpec } from '../../../packages/engine/scene3d/src/geometry/scatter.ts'
import { bindSurfaceQueries } from '../../../packages/engine/scene3d/src/geometry/surface-selection.ts'

test('实际网格散布的根和矩阵不受分块载入次序与边界影响', () => {
  const geo = new T.PlaneGeometry(100, 100).rotateX(-Math.PI / 2)
  const surface = bindSurfaceQueries(T, [{ surfaceId: 'ground', mesh: new T.Mesh(geo, new T.MeshBasicMaterial()) }])
  const min: Vec3 = [1, -1, -20],
    max: Vec3 = [3, 1, 20]
  const spec = {
    surface,
    spacing: 1,
    density: 0.25,
    seed: 7,
    rayTop: 3,
    rayBottom: -1,
    exclude: [{ id: 'path', min, max }]
  }
  const render = (tiles: ScatterSpec['cells'][]) => {
    const results = tiles.map((cells) => scatterOn(T, { ...spec, cells }))
    const projected = results
      .flatMap((r) => r.instances)
      .map(({ id, root, matrix }) => ({ id, root, matrix: matrix.toArray() }))
      .sort((a, b) => a.id.localeCompare(b.id))
    assert.equal(new Set(projected.map((p) => JSON.stringify(p.root))).size, projected.length)
    assert.ok(projected.every(({ root: [x] }) => x < 1 || x > 3))
    const rejected = results.flatMap((r) => r.rejected)
    assert.ok(rejected.length > 0 && rejected.every((r) => r.reason === 'excluded' && r.by === 'path'))
    return projected
  }
  const parts: ScatterSpec['cells'][] = [
    { x: [-3, 0], z: [-2, 2] },
    { x: [0, 2], z: [-2, 2] },
    { x: [2, 4], z: [-2, 2] }
  ]
  const result = render(parts)
  assert.deepEqual(render([parts[2]!, parts[0]!, parts[1]!]), result)
  assert.deepEqual(render([{ x: [-3, 4], z: [-2, 2] }]), result)
})

test('cross-tile scatter rejects a Float32 spacing failure before either tile can adopt a seam', () => {
  const spacing = 0.8
  const x = 2097153
  const geometry = new T.PlaneGeometry(30, 30).rotateX(-Math.PI / 2)
  const material = new T.MeshBasicMaterial()
  const mesh = new T.Mesh(geometry, material)
  mesh.position.set(x * 2 * spacing, 0, 0)
  mesh.updateMatrixWorld(true)
  const spec = {
    surface: bindSurfaceQueries(T, [{ surfaceId: 'actual-mesh', mesh }]),
    spacing,
    density: 0.39,
    seed: 8,
    rayTop: 3,
    rayBottom: -1
  }
  try {
    for (const span of [
      [x, x + 1],
      [x + 1, x + 2],
      [x, x + 2]
    ] as const)
      assert.throws(() => scatterOn(T, { ...spec, cells: { x: span, z: [0, 1] } }), {
        code: 'E_SCATTER_PRECISION'
      })
    const resolved = scatterOn(T, {
      ...spec,
      spacing: 2,
      density: 1 / 16,
      cells: { x: [838861, 838864], z: [0, 1] }
    })
    assert.equal(resolved.instances.length, 3)
    const batch = arrayOf(T, { geometry, material }, resolved.instances)
    try {
      const matrix = new T.Matrix4()
      const reads = batch.ids.map((_, index) => {
        batch.object.getMatrixAt(index, matrix)
        return matrix.elements[12]!
      })
      assert.ok(reads[1]! - reads[0]! >= 2 && reads[2]! - reads[1]! >= 2)
    } finally {
      batch.object.dispose()
    }
  } finally {
    geometry.dispose()
    material.dispose()
  }
})
