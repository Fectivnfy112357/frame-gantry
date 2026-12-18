import assert from 'node:assert/strict'
import test from 'node:test'
import * as THREE from 'three'
import { createFlowEmitter } from '../../../packages/engine/scene3d/src/environment/flow.ts'
import { createWindField } from '../../../packages/engine/scene3d/src/environment/wind.ts'
import { prepareSpray } from '../../../packages/engine/scene3d/src/environment/spray.ts'
import { waterTrack } from '../../../packages/engine/scene3d/src/motion.ts'

test('wind reversal reverses local bending while leaving a named geometry anchor unchanged', () => {
  const anchored = new THREE.Group()
  anchored.position.set(5, 1, 2)
  const crown = new THREE.Group()
  crown.position.y = 2
  anchored.add(crown)
  const parameters = {
    id: 'grove',
    seed: 72,
    min: [0, 0, 0] as const,
    max: [10, 10, 10] as const,
    wavelength: 9,
    periodSeconds: 3,
    bendPerSpeed: 0.1
  }
  const east = createWindField({ ...parameters, velocity: [4, 0, 0] })
  const west = createWindField({ ...parameters, velocity: [-4, 0, 0] })
  const initial = anchored.getWorldPosition(new THREE.Vector3()).toArray()
  const sample = crown.getWorldPosition(new THREE.Vector3()).toArray()
  const a = east.bendAt(sample, 0.75)
  const b = west.bendAt(sample, 0.75)
  assert.ok(a.angle > 0)
  assert.equal(a.angle, b.angle)
  assert.equal(a.phase, b.phase)
  crown.rotation.z = a.direction[0] * a.angle
  const topA = crown.localToWorld(new THREE.Vector3(0, 2, 0)).toArray()
  crown.rotation.z = b.direction[0] * b.angle
  const topB = crown.localToWorld(new THREE.Vector3(0, 2, 0)).toArray()
  assert.ok(topA[0] < initial[0] && topB[0] > initial[0])
  assert.deepEqual(anchored.getWorldPosition(new THREE.Vector3()).toArray(), initial)
  assert.deepEqual(west.sampleAt([10, 3, 2], 0.75), [0, 0, 0])
  assert.notEqual(east.strengthAt([1, 3, 2], 0.75), east.strengthAt(sample, 0.75))
})

test('an isolated nozzle changes flow direction, with half-open emission and no particles after expiry', () => {
  const input = {
    id: 'nozzle',
    seed: 12,
    mouth: [0, 2, 0] as const,
    initialSpeed: [4, 4] as const,
    acceleration: [0, -8, 0] as const,
    startSeconds: 1,
    stopSeconds: 2,
    ratePerSecond: 4,
    lifeSeconds: 0.5
  }
  const x = createFlowEmitter({ ...input, direction: [2, 0, 0] })
  const z = createFlowEmitter({ ...input, direction: [0, 0, -1] })
  assert.deepEqual(x.sampleAt(0), [])
  assert.deepEqual(
    x.sampleAt(1).map((s) => s.index),
    [0]
  )
  assert.deepEqual(
    x.sampleAt(1.5).map((s) => s.index),
    [1, 2]
  )
  assert.deepEqual(x.sampleAt(2), [{ index: 3, age: 0.25, position: [1, 1.75, 0], velocity: [4, -2, 0] }])
  assert.deepEqual(z.sampleAt(2), [{ index: 3, age: 0.25, position: [0, 1.75, -1], velocity: [0, -2, -4] }])
  assert.deepEqual(x.sampleAt(2.25), [])
  assert.deepEqual(
    x.sampleAt(1.5).map((s) => s.index),
    [1, 2]
  )
  assert.throws(() => createFlowEmitter({ ...input, direction: [0, 1, 0], ratePerSecond: 10_000 }), /PARTICLE_BUDGET/)
})

test('a true stone contact prepares spray matrices without a cast or renderer, and seeks cold', () => {
  const rock = waterTrack(
    'rock',
    'tip',
    'pond',
    [
      { frame: 0, position: [1, 2, 0] },
      { frame: 24, position: [1, -2, 0] }
    ],
    0,
    24
  )
  const source = { contacts: rock.entries, source: rock.contactSource('shot') }
  const spray = prepareSpray(THREE, [source, source], 24, 6, 0.03)
  assert.equal(spray.capacity, 6)
  const sample = (time: number) => {
    const matrices: number[][] = []
    const count = spray.sampleAt(time, (index, m: { toArray(): number[] }) => {
      matrices[index] = m.toArray()
    })
    assert.equal(matrices.length, count)
    return matrices
  }
  assert.deepEqual(sample(0.25), [])
  const captured = sample(0.51)
  assert.equal(captured.length, 6)
  assert.ok(captured.every((m) => m[13]! > 0))
  assert.deepEqual(sample(10), [])
  assert.deepEqual(sample(0.51), captured)
})
