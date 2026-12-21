import test from 'node:test'
import assert from 'node:assert/strict'
import * as T from 'three'
import { install } from '../../../packages/engine/scene3d/src/vendor-entry.ts'
import { queryArchivedSurface } from '@framegantry/scene3d/internal/archived-ray'
import type { WorldRayRecord } from '@framegantry/scene3d/internal/world-motion'

const source = () => ({
  kind: 'elevation',
  order: 'z-x',
  segments: 8,
  origin: [-4, -4],
  size: [8, 8],
  datum: 1,
  samples: Array.from({ length: 81 }, (_, i) => ((i % 9) - 4) / 4)
})
function mount() {
  const scene = new T.Scene()
  const camera = new T.PerspectiveCamera()
  const resources: { dispose(): void }[] = []
  const records: WorldRayRecord[] = []
  const { geom } = install({ THREE: T }).bind(
    {},
    {
      instancePath: 'panel',
      readScene: () => scene,
      readView: () => camera,
      readDraft: () => camera,
      retainResource: (r: { dispose(): void }) => resources.push(r),
      recordRay: (r: WorldRayRecord) => records.push(r)
    }
  )
  const surface = (input: unknown = source(), extra = {}) =>
    geom.surface({ surfaceId: 'hill', units: 'm', source: input, material: new T.MeshBasicMaterial(), ...extra })
  return { scene, camera, geom, surface, records, dispose: () => resources.forEach((r) => r.dispose()) }
}
const ray = { origin: [0.25, 4, -0.5], direction: [0, -1, 0], maxDistance: 4 }
test('高程按 Z 行 X 列保存，改点后坡度、签名、命中和邻块接缝可分别复核', () => {
  const input = source()
  const { surface } = mount()
  const original = surface(input)
  input.samples[31]! += 0.5
  assert.equal(original.heightAt(0, -1), 1)
  assert.equal(original.support(ray).worldPoint[1], 1.0625)
  assert.equal(original.support({ ...ray, origin: [-5, 4, 0] }), null)
  const changed = mount().surface(input)
  assert.equal(changed.support(ray).worldPoint[1], 1.1875)
  assert.notEqual(changed.signature, original.signature)
  assert.notDeepEqual(changed.slopes, original.slopes)
  assert.throws(() => mount().surface(input, { expectedSignature: original.signature }), /stale source/)
  const next = surface({ ...source(), origin: [4, -4], datum: 3 }, { surfaceId: 'east' })
  for (const z of [-4, -1, 2, 4]) {
    assert.equal(original.heightAt(4, z), next.heightAt(4, z))
    assert.equal(
      original.support({ ...ray, origin: [4, 4, z] }).worldPoint[1],
      next.support({ ...ray, origin: [4, 4, z] }).worldPoint[1]
    )
  }
})

test('双线性标量夹边，支撑严格取三角面。拒绝换轴、截断、高度溢出和存储后坍缩', () => {
  const input = source()
  input.samples.fill(0)
  input.datum = 0
  input.samples[10] = 1
  const hill = mount().surface(input)
  assert.equal(hill.heightAt(-3.5, -3.5), 0.25)
  assert.equal(hill.heightAt(-5, -3.5), 0)
  assert.equal(hill.support({ ...ray, origin: [-3.5, 4, -3.5] }).worldPoint[1], 0)
  for (const wrong of [
    { seed: 1 },
    { order: 'x-z' },
    { samples: [0] },
    { datum: 1e60 },
    { origin: [1e12, -4] },
    { controls: [{ x: 0, z: 1, height: 1 }] }
  ])
    assert.throws(() => mount().surface({ ...input, ...wrong }), /E_SURFACE_INPUT/)
})

test('原始属性与组保留材质槽和父级锚点，重复登记、越界索引、重叠组和奇异变换失败', () => {
  const { scene, surface } = mount()
  const parent = new T.Group()
  scene.add(parent)
  parent.position.set(1, 2, 3)
  parent.scale.set(2, 1, 0.5)
  parent.rotateY(Math.PI / 2)
  const source = {
    kind: 'triangles',
    position: [0, 0, 0, 1, 0, 0, 0, 1, 0, 1, 1, 0],
    index: [0, 1, 2, 2, 1, 3],
    uv: [0, 0, 1, 0, 0, 1, 1, 1],
    tangent: Array(4).fill([1, 0, 0, 1]).flat(),
    groups: [
      { start: 0, count: 3, materialIndex: 0 },
      { start: 3, count: 3, materialIndex: 1 }
    ],
    drawRange: { start: 0, count: 6 }
  }
  const material = [new T.MeshBasicMaterial(), new T.MeshBasicMaterial()]
  const data = { parent, material, anchors: { end: [1, 0, 0] } }
  for (const change of [
    { index: [0, 1, 5] },
    { groups: [source.groups[0], source.groups[0]] },
    { groups: [{ start: 0, count: 3, materialIndex: 2 }] }
  ])
    assert.throws(() => surface({ ...source, ...change }, data), /E_SURFACE_INPUT/)
  parent.scale.x = 0
  assert.throws(() => surface(source, data), /singular transform/)
  parent.scale.x = 2
  const mounted = surface(source, data)
  assert.equal(parent.children.length, 1)
  assert.ok(new T.Vector3(...mounted.anchor('end')).distanceTo(new T.Vector3(1, 2, 1)) < 1e-12)
  assert.equal(mounted.mesh.material[1], material[1])
  assert.throws(() => surface(source, data), /duplicate/)
  parent.position.x = 0
  assert.throws(() => mounted.anchor('end'), /changed/)
})

test('贴坡关节从支撑面解出行程与跟拍，限位失败回到前次有效姿态。卸载后可重算归档', () => {
  for (const max of [1, 2]) {
    const { scene, camera, geom, surface, records, dispose } = mount()
    const hill = surface()
    const carriage = new T.Group()
    const joint = new T.Group()
    scene.add(carriage)
    carriage.add(joint)
    joint.position.y = 0.25
    const route = geom.route(
      [
        [-1.75, 0, -0.5],
        [2.25, 0, -0.5]
      ],
      0,
      [{ fromSeconds: 0, toSeconds: 2, metresPerSecond: 2 }]
    )
    const spec = {
      surface: hill,
      carriage,
      joint,
      route,
      reader: 'motion',
      axis: [0, 1, 0],
      tip: [0, -0.25, 0],
      range: [0, max],
      rayHeight: 4,
      maxDistance: 4,
      tolerance: 1e-9,
      follow: { camera, distance: 4, height: 1 },
      archive: true
    }
    assert.throws(
      () => geom.supportSlide({ ...spec, follow: { ...spec.follow, camera: new T.PerspectiveCamera() } }),
      /camera/
    )
    const drive = geom.supportSlide(spec)
    assert.throws(() => geom.supportSlide(spec), /camera/)
    const at = (t: number) => drive.at({ sourceSeconds: t, position: route.at(t).position })
    const before = at(0)
    if (max === 1) {
      assert.throws(() => at(1), /residual 0.0625/)
      assert.deepEqual(joint.getWorldPosition(new T.Vector3()).toArray(), before.support.center)
      assert.deepEqual(camera.position.toArray(), before.camera.position)
    } else {
      const { support } = at(1)
      assert.deepEqual(support.tip, [0.25, 1.0625, -0.5])
      assert.deepEqual(camera.position.toArray(), [0.25, 2.3125, 3.5])
      assert.deepEqual(support.center, [0.25, 1.3125, -0.5])
      assert.ok(new T.Vector3(...support.normal).distanceTo(new T.Vector3(-1, 4, 0).normalize()) < 1e-9)
      assert.equal(support.travel, 1.0625)
      assert.equal(support.residual, 0)
    }
    dispose()
    assert.throws(() => at(0), /stale/)
    const surfaces = records[0]!.surfaces!
    assert.equal(
      queryArchivedSurface(surfaces, { origin: [1, 4, 1], direction: [0, -1, 0], maxDistance: 4 })[0]?.distance,
      2.75
    )
    for (const change of [{ ranges: undefined }, { index: new Uint32Array(8) }, { revision: 0 }, { worldMatrix: [] }])
      assert.throws(
        () =>
          queryArchivedSurface([{ ...surfaces[0], ...change } as never], {
            origin: [1, 4, 1],
            direction: [0, -1, 0],
            maxDistance: 4
          }),
        /E_SURFACE_ARCHIVE/
      )
  }
})
