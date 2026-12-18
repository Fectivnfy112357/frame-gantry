import assert from 'node:assert/strict'
import test from 'node:test'
import * as THREE from 'three'
import { axesOf, beamPose, isMirrored } from '../../../packages/engine/scene3d/src/geometry/alignment.ts'

test('梁和矩阵退化分别带可定位的错误码', () => {
  const bad: { code: string; pointer: string }[] = []
  const record = (action: () => unknown, pointer: string) => {
    assert.throws(action, (error: { code: string; pointer: string }) => {
      assert.ok(error.code)
      assert.equal(error.pointer, pointer)
      bad.push(error)
      return true
    })
  }
  record(() => beamPose(THREE, [1, 2, 3], [1, 2, 3], [1, 1]), '/to')
  record(() => beamPose(THREE, [0, 0, 0], [0, 2, 0], [0, 1]), '/section')
  record(() => beamPose(THREE, [0, 0, 0], [0, 2, 0], [1, 1], [0, NaN, 0]), '/reference')
  record(() => axesOf(new THREE.Matrix4().makeScale(1, 0, 1)), '/matrix')
  assert.equal(new Set(bad.map((x) => x.code)).size, 4)
})
test('平行参考轴产生正交基，四分之一局部点与梁轴一致', () => {
  const p = beamPose(THREE, [0, 0, 0], [0, 7, 0], [2, 3], [0, 1, 0])
  const { x, y, z } = axesOf(p)
  assert.deepEqual(y, [0, 1, 0])
  const dot = (a: number[], b: number[]) => a.reduce((n, v, i) => n + v * b[i]!, 0)
  for (const [a, b] of [
    [x, y],
    [y, z],
    [z, x]
  ] as const)
    assert.ok(Math.abs(dot(a, b)) < 1e-12)
  assert.deepEqual(new THREE.Vector3(0, -0.25, 0).applyMatrix4(p).toArray(), [0, 1.75, 0])
  assert.equal(isMirrored(p), false)
})
test('镜像和非均匀父级缩放不被纠正或写回', () => {
  const parent = new THREE.Group(),
    child = new THREE.Object3D()
  parent.scale.set(-2, 3, 0.5)
  parent.position.set(8, 0, 4)
  child.position.set(1, 2, 3)
  parent.add(child)
  parent.updateMatrixWorld(true)
  const before = child.matrixWorld.clone()
  assert.equal(isMirrored(child.matrixWorld), true)
  const axes = axesOf(child.matrixWorld)
  assert.deepEqual(axes.origin, [6, 6, 5.5])
  assert.equal(axes.x[0], -1)
  assert.deepEqual(child.matrixWorld.toArray(), before.toArray())
})
