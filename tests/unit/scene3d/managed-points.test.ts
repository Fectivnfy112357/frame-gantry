import test from 'node:test'
import assert from 'node:assert/strict'
import * as T from 'three'
import { createPointBudget } from '../../../packages/engine/scene3d/src/environment/point-budget.ts'
import { mountedPoints } from '../../../packages/engine/scene3d/src/environment/point-cloud.ts'
import { preparePointSurface } from '../../../packages/engine/scene3d/src/environment/point-surface.ts'
import type { Vec3 } from '@framegantry/schema'

test('受管点集按合成汇总峰值，相邻先退后入，复用两视图的同一源并逐份记缓冲', () => {
  const budget = createPointBudget()
  const lease = { from: 0, to: 4, count: 4096, version: 'v1' }
  const first = budget.reserve('left', 'air', lease)
  const second = budget.reserve('right', 'air', lease)
  assert.doesNotThrow(() => budget.checkAt(0, 0))
  assert.throws(() => budget.checkAt(2, 1))
  assert.doesNotThrow(() => budget.checkAt(4, 4096))
  assert.deepEqual(budget.measure(), { peak: 4096, buffers: 2, positionsBytes: 98304 })
  const later = budget.reserve('left', 'rain', { ...lease, from: 4, to: 6 })
  assert.throws(() => budget.reserve('front', 'rain', { ...lease, version: 'v2' }))
  assert.throws(() => budget.reserve('front', 'extra', { ...lease, count: 1 }))
  first()
  second()
  later()
  assert.equal(budget.measure().peak, 0)
})
function setup() {
  const scene = new T.Scene()
  const budget = createPointBudget()
  const retained: { dispose(): void }[] = []
  const create = mountedPoints(T, budget, {
    instancePath: 'a',
    readScene: () => scene,
    retainResource: (r) => retained.push(r),
    instanceClock: {
      instanceStartFrame: 0,
      validFrames: 25,
      localFrame: 0,
      projectSeconds: 0,
      fps: 12
    }
  })
  const frame = { node: scene, local: [0, 0, 0] as Vec3 }
  const options: Parameters<typeof create>[0] = {
    id: 'stars',
    count: 2,
    seed: 3,
    frame,
    referenceFrame: 0,
    span: [0, 25],
    map: 'id',
    spread: 0,
    maxDelayFraction: 0,
    fields: [],
    pointRadiusPx: 2,
    color: '#fff',
    keys: [0, 12, 25].map((at) => ({
      at,
      parts: [
        {
          partition: 'a',
          count: 2,
          samples: { kind: 'points', owner: frame, positions: Float32Array.from([1, 0, 0, 0, 0, 0]), ids: ['a', 'b'] }
        }
      ]
    }))
  }
  return { create, options, budget, scene, retained }
}
test('非零场景平移应用一次，锚点世界坐标与点绘制矩阵一致', () => {
  const { scene, create, options } = setup()
  scene.position.set(3, 4, 5)
  const [point] = create(options).drawAt(0)
  scene.updateMatrixWorld(true)
  const batch = scene.children.find((item: any) => item.isPoints)
  assert.deepEqual(new T.Vector3(...point!.position).applyMatrix4(batch.matrixWorld).toArray(), [4, 4, 5])
})
test('解析整圈回原位，先漂移后旋转与先旋转后漂移产生不同端点，拒绝零轴、缺标签、重复 ID 和分区不齐', () => {
  const { create, options, budget, retained } = setup()
  const vortex = { kind: 'vortex' as const, center: [0, 0, 0] as Vec3, axis: [0, 0, 1] as Vec3, turns: 1, falloff: 0 }
  const drift = { kind: 'drift' as const, direction: [1, 0, 0] as Vec3, distance: 1 }
  options.fields = [vortex]
  const a = create(options)
  assert.deepEqual(a.drawAt(6)[0]!.position.map(Math.round), [1, -0, 0])
  vortex.turns = 0.25
  const first = create({ ...options, id: 'b', fields: [drift, vortex] }).sampleAt(6)[0]!.position
  const second = create({ ...options, id: 'c', fields: [vortex, drift] }).sampleAt(6)[0]!.position
  assert.deepEqual(first.map(Math.round), [0, 2, 0])
  assert.deepEqual(second.map(Math.round), [1, 1, 0])
  for (const lease of retained) lease.dispose()
  assert.equal(budget.measure().buffers, 0)
  assert.throws(() => a.sampleAt(1))
  assert.throws(() => create({ ...options, fields: [{ ...vortex, axis: [0, 0, 0] }] }))
  const explicit = options.keys[1]!.parts[0]!.samples
  assert.ok(explicit.kind === 'points')
  for (const ids of [['a', 'a'], ['a', 'c'], undefined]) {
    explicit.ids = ids
    assert.throws(() => create(options))
  }
  options.keys[1]!.parts = []
  assert.throws(() => create(options))
  assert.equal(budget.measure().buffers, 0)
})
test('形态端点共享同一坐标，聚散扰动按点身份取样，独立对象与乱序绘制不改变已选点', () => {
  const { create, options } = setup()
  const target = options.keys[1]!.parts[0]!.samples
  assert.ok(target.kind === 'points')
  target.ids = ['b', 'a']
  target.positions = Float32Array.from([0, 0, 1, 1, 2, 3])
  const points = create({ ...options, maxDelayFraction: 0.3, spread: 0.5 })
  assert.deepEqual(points.drawAt(12)[0]!.position, [1, 2, 3])
  assert.ok(Math.abs(points.sampleAt(11.999999)[0]!.position[1] - 2) < 1e-5)
  const mid = points.drawAt(7)
  create({ ...options, id: 'irrelevant' }).drawAt(5)
  points.drawAt(0)
  assert.deepEqual(points.drawAt(7), mid)
  assert.deepEqual(points.reference()[0]!.path[0]!.position, points.reference()[0]!.path[2]!.position)
})
test('参考面积一比三在四分之一边界改选后区，双密度、退化、变更和重复面可辨', () => {
  const { scene, create, options } = setup()
  const region = (surfaceId: string, width: number, segments = 1) => {
    const mesh = new T.Mesh(new T.PlaneGeometry(width, 1, segments, segments), new T.MeshBasicMaterial())
    scene.add(mesh)
    return { surfaceId, mesh }
  }
  const a = region('a', 1),
    b = region('b', 3, 4)
  const surface = preparePointSurface(T, scene, [b, a])
  assert.equal(surface.area, 4)
  for (const fraction of [0.25 - Number.EPSILON, 0.25, 0.25 + Number.EPSILON]) {
    const picked = surface.sample(fraction, 0.25, 0.5)
    assert.equal(picked.surfaceId, fraction < 0.25 ? 'a' : 'b')
    assert.deepEqual(picked.weights, [0.5, 0.25, 0.25])
  }
  assert.throws(() => preparePointSurface(T, scene, [a, a]))
  assert.throws(() => preparePointSurface(T, scene, [region('flat', 0)]))
  options.keys[1]!.parts[0]!.samples = { kind: 'surfaces', regions: [b, a] }
  const cloud = create({ ...options, map: 'spatial' })
  cloud.drawAt(1)
  b.mesh.geometry.attributes.position.array[0] += 1
  assert.throws(() => cloud.drawAt(1))
  a.mesh.removeFromParent()
  assert.throws(() => cloud.drawAt(0))
})
