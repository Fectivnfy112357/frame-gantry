import assert from 'node:assert/strict'
import test from 'node:test'
import * as T from 'three'
import { createSlideAssembly } from '../../../packages/engine/scene3d/src/geometry/assembly.ts'

test('机构不依赖人物，枢轴与轨道随父级共变换并按行程限位', () => {
  const mechanism = createSlideAssembly(T, {
    track: { pivot: [2, 5, 1], axis: [0, 0, 1] },
    part: { pivot: [1, 1, 1], axis: [1, 0, 0] },
    limit: [-2, 4]
  })
  const parent = new T.Matrix4()
    .makeRotationY(Math.PI / 2)
    .scale(new T.Vector3(-2, 3, 0.5))
    .setPosition(0, 2, 1)
  for (const request of [9, 3, -1, -9, 3]) {
    const solution = mechanism.at(request)
    const assembly = parent.clone().multiply(solution.local)
    const actual = new T.Vector3(1, 1, 1).applyMatrix4(assembly)
    const expected = new T.Vector3(2, 5, 1 + solution.distance).applyMatrix4(parent)
    assert.ok(actual.distanceTo(expected) < 1e-12)
    const direction = new T.Vector3(1, 0, 0).transformDirection(assembly)
    assert.ok(direction.distanceTo(new T.Vector3(0, 0, 1).transformDirection(parent)) < 1e-12)
    assert.deepEqual(solution.limit, [-2, 4])
    assert.equal(solution.limited, request > 4 || request < -2)
  }
  assert.throws(() => mechanism.at(NaN), { pointer: '/distance' })
})

test('named vertical assembly adopts the hard stops and an immobile stop remains stable', () => {
  const track = { pivot: [0.3, 0.5, 0.2], axis: [0, 1, 0] } as const
  const part = { pivot: [-0.21, 0.15, -0.3], axis: [1, 0, 0] } as const
  const mechanism = createSlideAssembly(T, {
    track: { pivot: [...track.pivot], axis: [...track.axis] },
    part: { pivot: [...part.pivot], axis: [...part.axis] },
    limit: [-1.1, 2]
  })
  const owner = new T.Group()
  owner.position.set(4, 1.8, 7.8)
  owner.rotation.y = Math.PI / 2
  owner.scale.x = -1
  const carriage = new T.Group()
  carriage.matrixAutoUpdate = false
  owner.add(carriage)
  const pivotNode = new T.Object3D()
  pivotNode.position.set(...part.pivot)
  carriage.add(pivotNode)
  for (const [d, y, limited] of [
    [9, 4.3, true],
    [2, 4.3, false],
    [-9, 1.2, true],
    [0, 2.3, false]
  ] as const) {
    const adopted = mechanism.at(d)
    carriage.matrix.copy(adopted.local)
    owner.updateWorldMatrix(true, true)
    assert.ok(pivotNode.getWorldPosition(new T.Vector3()).distanceTo(new T.Vector3(4.2, y, 8.1)) < 1e-12)
    assert.equal(adopted.limited, limited)
  }
  const locked = createSlideAssembly(T, {
    track: { pivot: [3, 1, 5], axis: [1, 0, 0] },
    part: { pivot: [1, 2, 3], axis: [0, 0, 1] },
    limit: [0, 0]
  })
  assert.deepEqual(locked.at(-9).local.elements, locked.at(9).local.elements)
  assert.deepEqual(locked.at(0).pivot, [3, 1, 5])
})
