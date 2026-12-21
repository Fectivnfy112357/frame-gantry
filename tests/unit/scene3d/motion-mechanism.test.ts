import test from 'node:test'
import assert from 'node:assert/strict'
import * as THREE from 'three'
import { install } from '../../../packages/engine/scene3d/src/vendor-entry.ts'

const near = (actual: { toArray(): number[] }, expected: number[]) =>
  actual
    .toArray()
    .forEach((value, i) => assert.ok(Math.abs(value - expected[i]!) < 1e-9, `${actual.toArray()} ≠ ${expected}`))

test('native mounted mechanism owns hinge and linked slide transforms with no actor', () => {
  const scene = new THREE.Scene()
  const root = new THREE.Group()
  root.position.set(4, 5, 0)
  scene.add(root)
  const door = new THREE.Group()
  const handle = new THREE.Group()
  root.add(door)
  door.add(handle)
  door.position.set(2, 0, 0)
  handle.position.set(1, 0, 0)
  const kit = install({ THREE }).bind(undefined, { instancePath: 'machine', readScene: () => scene })
  const bindings = [
    {
      id: 'door',
      object: door,
      kind: 'hinge',
      axis: [0, 0, 2],
      pivot: [1, 0, 0],
      range: [-Math.PI / 2, Math.PI / 2],
      driver: { kind: 'local', id: 'angle' }
    },
    {
      id: 'handle',
      object: handle,
      kind: 'slide',
      axis: [1, 0, 0],
      range: [-1, 1],
      driver: { kind: 'linked', jointId: 'door', ratio: 2, offset: 0 }
    }
  ]
  const mechanism = kit.motion.mechanism(bindings)
  assert.throws(() => kit.motion.mechanism(bindings), /E_MECHANISM_OWNER.*machine\/door/)
  assert.deepEqual(mechanism.apply(new Map([['angle', Math.PI]])), [
    { id: 'door', travel: Math.PI / 2, residual: Math.PI / 2 },
    { id: 'handle', travel: 1, residual: Math.PI - 1 }
  ])
  near(door.getWorldPosition(new THREE.Vector3()), [5, 6, 0])
  near(handle.getWorldPosition(new THREE.Vector3()), [5, 8, 0])
  assert.throws(() => mechanism.apply(new Map()), /E_MECHANISM_DRIVE/)
  near(handle.getWorldPosition(new THREE.Vector3()), [5, 8, 0])
  mechanism.apply(new Map([['angle', -Math.PI / 2]]))
  near(handle.getWorldPosition(new THREE.Vector3()), [5, 4, 0])
  mechanism.apply(new Map([['angle', 0]]))
  near(handle.getWorldPosition(new THREE.Vector3()), [7, 5, 0])
  mechanism.apply(new Map([['angle', Math.PI]]))
  near(handle.getWorldPosition(new THREE.Vector3()), [5, 8, 0])
  root.removeFromParent()
  scene.add(root)
  assert.throws(() => mechanism.apply(new Map([['angle', 0]])), /E_MECHANISM_STALE/)
  mechanism.release()
  const replacement = kit.motion.mechanism(bindings)
  replacement.release()
})

test('cannot bind a foreign scene or publish a pose after an external transform write', () => {
  const scene = new THREE.Scene()
  const foreign = new THREE.Scene()
  const object = new THREE.Group()
  const kit = install({ THREE }).bind(undefined, { instancePath: 'machine', readScene: () => scene })
  const bind = () =>
    kit.motion.mechanism([
      {
        id: 'fixed',
        object,
        kind: 'slide',
        axis: [1, 0, 0],
        range: [0, 0],
        driver: { kind: 'local', id: 'input' }
      }
    ])
  foreign.add(object)
  assert.throws(bind, /E_MECHANISM_OWNER/)
  scene.add(object)
  const mechanism = bind()
  assert.deepEqual(mechanism.apply(new Map([['input', 1]])), [{ id: 'fixed', travel: 0, residual: 1 }])
  near(object.position, [0, 0, 0])
  object.position.x = 3
  assert.throws(() => mechanism.apply(new Map([['input', 1]])), /E_MECHANISM_STALE/)
  near(object.position, [3, 0, 0])
})

test('an unrepresentable late pose publishes none of the valid earlier rows', () => {
  const scene = new THREE.Scene()
  const first = new THREE.Group()
  const last = new THREE.Group()
  last.position.x = Number.MAX_VALUE
  scene.add(first, last)
  const kit = install({ THREE }).bind(undefined, { instancePath: 'machine', readScene: () => scene })
  const slide = {
    kind: 'slide',
    axis: [1, 0, 0],
    range: [0, Number.MAX_VALUE],
    driver: { kind: 'local', id: 'drive' }
  }
  const rows = [
    { ...slide, id: 'first', object: first },
    { ...slide, id: 'last', object: last }
  ]
  assert.throws(() => kit.motion.mechanism([{ ...rows[0], kind: 'unknown' }]), /E_MECHANISM_AXIS/)
  const motion = kit.motion.mechanism(rows)
  assert.throws(() => motion.apply(new Map([['drive', Number.MAX_VALUE]])), /E_MECHANISM_POSE.*last/)
  assert.equal(first.position.x, 0)
  assert.equal(last.position.x, Number.MAX_VALUE)
  motion.release()
})
