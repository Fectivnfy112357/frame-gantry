import test from 'node:test'
import assert from 'node:assert/strict'
import * as T from 'three'
import { createVenuePreset } from '../../../packages/sdk/api/examples/scenery/components/shots/pool/src/venue-preset.ts'
import { structureGrid } from '../../../packages/engine/scene3d/src/architecture/structure.ts'
import { createSurface } from '../../../packages/engine/scene3d/src/materials/surface.ts'
import { staticGroup } from '../../../packages/engine/scene3d/src/geometry/batching.ts'
import { createStaging } from '../../../packages/engine/scene3d/src/staging.ts'

const kit = { surface: createSurface(T, () => 'rgb(187,167,161)') }
const { hall } = createVenuePreset(T, {
  ...kit,
  ...createStaging(T, (meshes) => staticGroup(T, meshes)),
  geom: { structureGrid }
})
const wide = { span: 24, depth: 60, back: -30, bays: 13, aisle: 6, eave: 10, rise: 4, gallery: 4.7 }
function batches(root: any) {
  const meshes: any[] = []
  root.traverse((node: any) => {
    if (node.isMesh) meshes.push(node)
  })
  return meshes
}

test('大厅实际跨度、开放中庭、回廊和上层看台均随参数定位，构件按材质合批', () => {
  for (const spec of [wide, { span: 9, depth: 12, back: -4, bays: 4, aisle: 2.5, eave: 6, rise: 1.5, gallery: 3.4 }]) {
    const root = hall(spec)
    root.updateMatrixWorld(true)
    const meshes = batches(root)
    assert.ok(meshes.length < 30)
    assert.ok(meshes.some((m) => m.isInstancedMesh && m.count > 100))
    assert.ok(meshes.some((m) => m.material.isMeshBasicMaterial && !m.castShadow))
    const { span, back, aisle, gallery, eave, rise, depth } = spec
    function down(x: number, z: number, y: number) {
      return new T.Raycaster(new T.Vector3(x, y, z), new T.Vector3(0, -1, 0)).intersectObject(root)[0]?.point.y
    }
    const z = back + depth * 0.63
    assert.equal(down(0, z, gallery), undefined)
    for (const x of [span / 2 + 0.5, 0]) {
      const actual = down(x, x === 0 ? back + aisle * 0.32 : z, gallery + 0.22)
      assert.ok(actual !== undefined && Math.abs(actual - gallery) < 1e-5)
    }
    const ridge = down(0.04, z, eave + rise + 1)
    assert.ok(ridge !== undefined && Math.abs(ridge - eave - rise) < 0.2)
    const tier = down(span / 2 + aisle * 0.65, z, eave - 0.15)
    if (spec === wide) assert.ok(tier !== undefined && tier > gallery + 2.88)
  }
})

test('材料老化依赖种子，同一输入得到相同表面，不共享可变材质', () => {
  const sample = (seed: number) => {
    const mesh = batches(hall({ seed, depth: 5, bays: 2 })).find((m) => m.material.bumpMap)
    return mesh.material
  }
  const a = sample(19),
    b = sample(19),
    c = sample(20)
  assert.notEqual(a, b)
  assert.deepEqual(a.bumpMap.image.data, b.bumpMap.image.data)
  assert.notDeepEqual(a.bumpMap.image.data, c.bumpMap.image.data)
})
test('无有效净高、开间或材质参数时在构造前拒绝', () => {
  for (const spec of [
    { span: 0 },
    { back: NaN },
    { aisle: 0 },
    { depth: -1 },
    { eave: 5, gallery: 4 },
    { rise: 0 },
    { seed: 0.5 },
    { wear: 2 },
    { bays: 0 },
    { bays: 1.2 }
  ]) {
    assert.throws(() => hall(spec), /E_HALL_DIMENSIONS/)
  }
})
