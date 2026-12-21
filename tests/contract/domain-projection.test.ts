import test from 'node:test'
import assert from 'node:assert/strict'
import * as THREE from 'three'
import { screenProjectionSchema } from '@framegantry/schema'
import { projectScreenPoint } from '@framegantry/scene3d'

const viewport = { width: 200, height: 100 }
const identity = { objectId: 'actor', resultName: 'hand', seconds: 0.125 }

test('透视与正交视图按同秒最终矩阵分别投影，不把裁剪当遮挡', () => {
  const perspective = new THREE.PerspectiveCamera(90, 2, 1, 10)
  const orthographic = new THREE.OrthographicCamera(-2, 2, 1, -1, 1, 10)
  perspective.updateMatrixWorld()
  orthographic.updateMatrixWorld()
  const a = projectScreenPoint(THREE, perspective, [1, 0, -2], viewport, { ...identity, viewId: 'perspective' })
  const b = projectScreenPoint(THREE, orthographic, [1, 0, -2], viewport, { ...identity, viewId: 'orthographic' })
  assert.ok(Math.abs(a.point![0] - 125) < 1e-10)
  assert.ok(Math.abs(b.point![0] - 150) < 1e-10)
  assert.deepEqual([a.point![1], b.point![1]], [50, 50])
  assert.deepEqual(screenProjectionSchema.parse(a), a)
  assert.deepEqual(screenProjectionSchema.parse(b), b)
  assert.equal(a.seconds, 0.125)
  assert.notEqual(a.viewId, b.viewId)
  assert.deepEqual(a.visibility, { kind: 'unknown', reason: 'no-occluder-set' })
})

test('投影区分镜后、零深度、近远面及侧越界，镜后方向不翻转', () => {
  const camera = new THREE.PerspectiveCamera(90, 2, 1, 10)
  camera.updateMatrixWorld()
  const project = (point: [number, number, number]) =>
    projectScreenPoint(THREE, camera, point, viewport, { ...identity, viewId: 'main' })
  assert.deepEqual([project([0, 0, 1]).clip, project([0, 0, 0]).clip], ['behind', 'behind'])
  assert.equal(project([0, 0, 1]).edgeDirection, null)
  assert.equal(project([0, 0, 0]).edgeDirection, null)
  assert.deepEqual(project([-1, 0, 0]).edgeDirection, [-1, 0])
  assert.deepEqual(project([1, 0, 0]).edgeDirection, [1, 0])
  assert.deepEqual(project([-1, 0, 1]).edgeDirection, [-1, 0])
  assert.deepEqual(project([1, 0, 1]).edgeDirection, [1, 0])
  camera.projectionMatrix.elements[4] = 0.5
  const behindSkew = project([0, 1, 1]).edgeDirection!
  assert.ok(Math.abs(behindSkew[0] - Math.SQRT1_2) < 1e-12)
  assert.ok(Math.abs(behindSkew[1] + Math.SQRT1_2) < 1e-12)
  camera.projectionMatrix.elements[4] = 0
  assert.deepEqual([project([0, 0, -0.5]).clip, project([0, 0, -11]).clip], ['near', 'far'])
  assert.equal(project([0, 0, -0.5]).point, null)
  const lateral = project([8, 0, -2])
  assert.equal(lateral.clip, 'lateral')
  assert.ok(lateral.point![0] > viewport.width)
  assert.deepEqual(lateral.edgeDirection, [1, 0])
  assert.deepEqual(lateral.visibility, { kind: 'unknown', reason: 'frustum-only' })
  const ortho = new THREE.OrthographicCamera(-2, 2, 1, -1, 1, 10)
  ortho.position.set(0, 0, 4)
  ortho.updateMatrixWorld()
  const orthoProject = (point: [number, number, number]) =>
    projectScreenPoint(THREE, ortho, point, viewport, { ...identity, viewId: 'ortho' })
  assert.equal(orthoProject([0, 0, 4]).clip, 'behind')
  assert.equal(orthoProject([0, 0, 3.5]).clip, 'near')
  assert.equal(orthoProject([0, 0, -7]).clip, 'far')
  assert.equal(orthoProject([3, 0, 2]).clip, 'lateral')
  assert.deepEqual(orthoProject([-1, 0, 5]).edgeDirection, [-1, 0])
  ortho.near = 0
  ortho.updateProjectionMatrix()
  const atOrigin = orthoProject([0, 0, 4])
  assert.equal(atOrigin.clip, 'inside')
  assert.deepEqual(atOrigin.point, [100, 50])
  assert.deepEqual(screenProjectionSchema.parse(atOrigin), atOrigin)
  assert.equal(orthoProject([0, 0, 4.01]).clip, 'behind')
  assert.equal(orthoProject([0, 0, 3.99]).clip, 'inside')
  const adjusted = new THREE.PerspectiveCamera(90, 2, 2, 10)
  camera.projectionMatrix.copy(adjusted.projectionMatrix)
  assert.equal(project([0, 0, -1.5]).clip, 'near')
  assert.equal(project([0, 0, -1.5]).point, null)
  camera.coordinateSystem = THREE.WebGPUCoordinateSystem
  assert.throws(() => project([1, 0, 1]), /E_SCREEN_PROJECTION_MATRIX/)
  camera.coordinateSystem = THREE.WebGLCoordinateSystem
  camera.matrixWorldInverse.makeScale(0, 1, 1)
  assert.throws(() => project([0, 0, -2]), /E_SCREEN_PROJECTION_MATRIX/)
  camera.matrixWorldInverse.identity()
  camera.projectionMatrix.elements[0] = NaN
  assert.throws(() => project([1, 0, 1]), /E_SCREEN_PROJECTION_MATRIX/)
})

test('齐次仿射视图的非单位尺度不改变投影，非仿射行仍拒绝', () => {
  const camera = new THREE.PerspectiveCamera(60, 1, 0.1, 15)
  camera.matrixWorldInverse.identity()
  const inspect = () => projectScreenPoint(THREE, camera, [0.25, 0, -3], viewport, { ...identity, viewId: 'affine' })
  const expected = inspect()
  camera.matrixWorldInverse.multiplyScalar(1 + Number.EPSILON)
  assert.deepEqual(inspect(), expected)
  camera.matrixWorldInverse.elements[3] = 0.01
  assert.throws(inspect, /E_SCREEN_PROJECTION_MATRIX/)
})
