import assert from 'node:assert/strict'
import test from 'node:test'
import * as T from 'three'
import { install } from '../../../packages/engine/scene3d/src/vendor-entry.ts'
import type { WorldRayRecord } from '../../../packages/engine/scene3d/src/motion/world-motion.ts'

function mount() {
  const scene = new T.Scene()
  const records: WorldRayRecord[] = []
  const resources: { dispose(): void }[] = []
  const scope = install({ THREE: T }).bind(
    {},
    {
      readScene: () => scene,
      instancePath: 'wide',
      retainResource: (r: { dispose(): void }) => resources.push(r),
      recordRay: (record: WorldRayRecord) => records.push(record)
    }
  )
  const surface = new T.Mesh(new T.PlaneGeometry(4, 2), new T.MeshBasicMaterial())
  scene.add(surface)
  surface.position.z = -3
  const bind = (units = 'm', mesh = surface) =>
    scope.geom.query([{ surfaceId: 'board', mesh }], { record: 'part', units })
  return { scene, surface, records, bind, release: () => resources.forEach((r) => r.dispose()) }
}
const request = { origin: [0.5, 0.125, 1], direction: [0, 0, -3], maxDistance: 5 }

test('记录实际米制射线、所选三角形和已查完的空命中，返回值修改不影响记录', () => {
  const { bind, records } = mount()
  const q = bind()
  const hits = q.ray(request, 'board')
  assert.equal(hits.length, 1)
  hits[0].distance = 0
  assert.deepEqual(q.ray({ ...request, maxDistance: 3 }), [])
  const [hit, miss] = records
  assert.ok(hit?.complete && miss?.complete)
  assert.deepEqual(hit.origin, request.origin)
  assert.deepEqual(hit.direction, request.direction)
  assert.deepEqual(hit.unitDirection, [0, 0, -1])
  assert.equal(hit.targets[0]?.worldMatrix[14], -3)
  assert.equal(hit.hits[0]?.distance, 4)
  assert.deepEqual(hit.hits[0]?.worldPoint, [0.5, 0.125, -3])
  assert.deepEqual(miss.hits, [])
})

test('错误单位、外部场景、第二份网格构造器、截短数据与着色器变形不能登记', async () => {
  const { bind, scene, surface } = mount()
  assert.throws(() => bind('cm'), /E_SURFACE_RECORD/)
  scene.remove(surface)
  assert.throws(() => bind(), /E_SURFACE_RECORD/)
  scene.add(surface)
  // CJS 是同一实例的兼容入口。另一个模块 URL 才会独立求值。
  const other = await import(new URL('./three.core.js?second', import.meta.resolve('three')).href)
  const foreign = new other.Mesh(new other.PlaneGeometry(), new other.MeshBasicMaterial())
  assert.equal(foreign instanceof T.Mesh, false)
  scene.add(foreign)
  assert.throws(() => bind('m', foreign), /E_SURFACE_RECORD/)
  surface.geometry.setIndex([0, 1])
  assert.throws(() => bind(), /E_SURFACE_RECORD/)
  surface.geometry = new T.PlaneGeometry()
  surface.material = new T.ShaderMaterial()
  assert.throws(() => bind(), /E_SURFACE_RECORD/)
})

test('提前移除、资源作废、未标记顶点改写、换代和卸载都不能复用旧索引', () => {
  for (const change of ['remove', 'dispose', 'position', 'replace', 'release']) {
    const { scene, surface, bind, release, records } = mount()
    const q = bind()
    q.ray(request)
    switch (change) {
      case 'remove':
        scene.remove(surface)
        scene.add(surface)
        break
      case 'dispose':
        surface.geometry.dispose()
        break
      case 'position':
        surface.geometry.attributes.position.setX(0, 0.5)
        break
      case 'replace':
        surface.geometry = new T.PlaneGeometry()
        break
      case 'release':
        release()
        release()
        break
    }
    assert.throws(() => q.ray(request), /E_SURFACE_RECORD/)
    assert.equal(records[1]?.complete, false)
    assert.throws(() => q.nearest([0, 0, 0], 5), /E_SURFACE_RECORD/)
  }
})
