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
