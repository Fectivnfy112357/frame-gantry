import test from 'node:test'
import assert from 'node:assert/strict'
import * as THREE from 'three'
import { attachPointSchema } from '@framegantry/schema'
import { defineAttachPoint, attachWorldAt, projectScreenPoint } from '@framegantry/scene3d'

const point = defineAttachPoint({
  objectId: 'actor',
  pointId: 'hand',
  localPosition: [1, 2, 0],
  localNormal: [1, 1, 0],
  localForward: [1, 0, 0]
})

test('几何生产的锚点符合冻结形状，拒绝缺失的对象身份', () => {
  assert.deepEqual(attachPointSchema.parse(point), point)
  assert.throws(() => defineAttachPoint({ ...point, objectId: '' }), /E_ATTACH_POINT/)
})

test('同秒空间锚点区分点、方向与逆转置法线，退化变换拒绝', () => {
  const transform = new THREE.Matrix4().compose(
    new THREE.Vector3(5, 1, 0),
    new THREE.Quaternion(),
    new THREE.Vector3(2, 1, 0.5)
  )
  const result = attachWorldAt(THREE, point, () => transform.elements, 0.125)
  assert.deepEqual(result.position, [7, 3, 0])
  assert.ok(Math.abs(result.forward[0] - 2 / Math.sqrt(5)) < 1e-12)
  assert.ok(Math.abs(result.forward[1] + 1 / Math.sqrt(5)) < 1e-12)
  assert.throws(
    () => attachWorldAt(THREE, { ...point, localForward: [2, 2, 0] }, () => transform.elements, 0),
    /E_ATTACH_DIRECTION/
  )
  assert.ok(Math.abs(result.normal[0] - 1 / Math.sqrt(5)) < 1e-12)
  assert.ok(Math.abs(result.normal[1] - 2 / Math.sqrt(5)) < 1e-12)
  assert.throws(
    () => attachWorldAt(THREE, point, () => new THREE.Matrix4().makeScale(0, 1, 1).elements, 0),
    /E_ATTACH_TRANSFORM/
  )
  assert.throws(() => attachWorldAt(THREE, point, () => null as any, 0), /E_ATTACH_TRANSFORM/)
  assert.throws(
    () => attachWorldAt(THREE, { ...point, localNormal: [NaN, 1, 0] }, () => transform.elements, 0),
    /E_ATTACH_DIRECTION/
  )
})

test('几何锚点的同秒世界位置供摄影投影读取', () => {
  const camera = new THREE.OrthographicCamera(-4, 4, 2, -2, 1, 20)
  camera.position.z = 10
  camera.updateMatrixWorld()
  const anchor = attachWorldAt(THREE, point, () => new THREE.Matrix4().makeTranslation(0, -2, 0).elements, 0.5)
  const projection = projectScreenPoint(
    THREE,
    camera,
    anchor.position,
    { width: 200, height: 100 },
    { objectId: point.objectId, resultName: point.pointId, viewId: 'main', seconds: 0.5 }
  )
  assert.deepEqual(projection.point, [125, 50])
  assert.equal(projection.clip, 'inside')
})
