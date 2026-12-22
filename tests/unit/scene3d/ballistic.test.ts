import assert from 'node:assert/strict'
import test from 'node:test'
import * as THREE from 'three'
import { mountedParticles } from '../../../packages/engine/scene3d/src/environment/ballistic.ts'

type Input = Parameters<ReturnType<typeof mountedParticles>>[0]
const emitter: Input['emitters'][number] = {
  id: 'debris',
  seed: 11,
  count: 1,
  startSeconds: 2,
  spreadSeconds: 0,
  lifeSeconds: 5,
  origin: [0, 1, 0],
  extent: [0, 0, 0],
  velocity: [3, 0, -1],
  jitter: [0, 0, 0],
  gravity: 2,
  radius: 0.1,
  color: '#ff0000',
  opacity: 0.9,
  groundY: 0,
  restitution: 0.75,
  impact: { count: 2, speed: 2, radius: 0.08, color: '#00ff00', lifeSeconds: 1 }
}
const input: Input = { maxBytes: 192, maxInstances: 3, emitters: [emitter] }

test('预算包含每个发射器的四边形和所有预留的派生实例，分配前检查完整清单', () => {
  const scene = new THREE.Scene()
  let allocations = 0
  class Group extends THREE.Group {
    constructor() {
      super()
      allocations++
    }
  }
  const mount = mountedParticles(
    { ...THREE, Group },
    () => scene,
    () => {}
  )
  const second = { ...emitter, id: 'spark' }
  const pair = { emitters: [emitter, second], maxBytes: 384, maxInstances: 6 }
  for (const bad of [
    { ...input, maxInstances: 2 },
    { ...input, maxBytes: 191 },
    { ...pair, maxInstances: 5 },
    { ...pair, maxBytes: 383 },
    { ...input, maxInstances: NaN },
    { ...input, maxBytes: Infinity },
    { ...input, emitters: [] },
    { ...pair, emitters: [emitter, emitter] },
    ...[
      { groundY: undefined },
      { groundY: 2 },
      { count: Number.MAX_SAFE_INTEGER },
      { seed: Infinity },
      { extent: [0, -1, 0] },
      { origin: [1, 2] },
      { restitution: 2 },
      { impact: { count: 1 } },
      { radius: 0 },
      { lifeSeconds: -1 },
      { gravity: 0 },
      { opacity: 2 },
      { color: 'red' }
    ].map((e) => ({ ...input, emitters: [{ ...emitter, ...e }] }))
  ])
    assert.throws(() => mount(bad as Input), /E_BALLISTIC_PARTICLES/)
  assert.equal(allocations, 0)
  const p = mount(pair)
  assert.deepEqual(p.usage(), { instances: 6, bytes: 384 })
  assert.equal(allocations, 1)
  p.dispose()
})

test('首次和二次接触由初始值求解，寿命不足时没有派生粒子', () => {
  const scene = new THREE.Scene()
  const mount = mountedParticles(
    THREE,
    () => scene,
    () => {}
  )
  const p = mount(input)
  const mesh = p.object.children[0]
  assert.equal(mesh.geometry.instanceCount, 3)
  const { launch, timing } = mesh.geometry.attributes
  assert.deepEqual([...timing.array.slice(0, 4)], [2, 2.5, 1, -1])
  for (const i of [1, 2]) {
    assert.deepEqual([...launch.array.slice(i * 3, i * 3 + 3)], [3, 0, -1])
    assert.equal(timing.getX(i), 3)
    assert.equal(timing.getW(i), 1)
    assert.ok(timing.getY(i) > 0 && timing.getY(i) <= 1)
  }
  const short = mount({ ...input, emitters: [{ ...emitter, lifeSeconds: 0.5 }] })
  const t = short.object.children[0].geometry.attributes.timing
  assert.equal(t.getY(0), 0.5)
  assert.equal(t.getY(1), 0)
  p.dispose()
  short.dispose()
})

test('独立随机流支持跨机位乱序，更新只写时钟与水平风速', () => {
  const scene = new THREE.Scene()
  const mount = mountedParticles(
    THREE,
    () => scene,
    () => {}
  )
  const rain: Input['emitters'][number] = {
    ...emitter,
    count: 34100,
    extent: [1, 0.5, 1],
    jitter: [1, 1, 1],
    spreadSeconds: 2,
    impact: undefined,
    restitution: undefined,
    groundY: undefined
  }
  const batch = { maxInstances: 34100, maxBytes: 34100 * 40 + 72, emitters: [rain] }
  const p = mount(batch)
  const q = mount(batch)
  assert.equal(p.object.visible, false)
  const { geometry, material } = p.object.children[0]
  const payload = Object.values(geometry.attributes).reduce<number>((n, a: any) => n + a.array.byteLength, 0)
  assert.deepEqual(p.usage(), { instances: 34100, bytes: payload })
  const reference = q.object.children[0].geometry.attributes
  const original = geometry.attributes.launch
  for (const t of [1, 5, 1]) p.drawAt(t, [2, 13, -3])
  assert.equal(p.object.visible, true)
  assert.equal(material.uniforms.seconds.value, 1)
  assert.deepEqual(material.uniforms.wind.value.toArray(), [2, -3])
  assert.equal(original, geometry.attributes.launch)
  for (const name of ['launch', 'velocity', 'timing']) {
    assert.deepEqual(geometry.attributes[name].array, reference[name].array)
    assert.equal(geometry.attributes[name].version, 0)
  }
  assert.throws(() => p.drawAt(NaN), /time or wind/)
  assert.throws(() => p.drawAt(0, [Infinity, 0, 0]), /time or wind/)
  p.dispose()
  q.dispose()
})

test('宿主和调用方同时回收时每项资源仅释放一次，挂载失败会撤销对象', () => {
  const scene = new THREE.Scene()
  const error = Error('retain failed')
  assert.throws(
    () =>
      mountedParticles(
        THREE,
        () => scene,
        () => {
          throw error
        }
      )(input),
    (e) => e === error
  )
  assert.equal(scene.children.length, 0)
  assert.throws(() => mountedParticles(THREE)(input), /inactive owner/)
  let lease: { dispose(): void } | undefined
  const mount = mountedParticles(
    THREE,
    () => scene,
    (value) => {
      lease = value
    }
  )
  const p = mount(input)
  const { geometry, material } = p.object.children[0]
  let disposed = 0
  for (const r of [geometry, material]) r.addEventListener('dispose', () => disposed++)
  geometry.dispose()
  assert.throws(() => p.drawAt(0), /inactive owner/)
  lease!.dispose()
  p.dispose()
  assert.equal(disposed, 2)
  assert.equal(scene.children.length, 0)
  const q = mount(input)
  scene.remove(q.object)
  assert.throws(() => q.drawAt(0), /inactive owner/)
})
