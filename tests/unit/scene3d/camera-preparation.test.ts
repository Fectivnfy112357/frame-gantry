import assert from 'node:assert/strict'
import test from 'node:test'
import * as THREE from 'three'
import { readShotFraming } from '@framegantry/compiler'
import { pathSampler, preparePathCoefficients } from '../../../packages/engine/scene3d/src/camera/path-coefficients.ts'
import type { Vec3 } from '../../../packages/engine/scene3d/src/model-doc.ts'

test('compiled camera segments agree exactly with continuous Catmull–Rom sampling away from and at knots', () => {
  const points: Vec3[] = [
    [-0.5, 0, 2],
    [0, 2, -2],
    [1, 1, 4],
    [4.125, 0, 1]
  ]
  const original = new THREE.CatmullRomCurve3(
    points.map((row) => new THREE.Vector3(...row)),
    false,
    'catmullrom',
    0.5
  )
  const baked = pathSampler(preparePathCoefficients({ points, lookAt: [0, 0, 0] }).position)
  for (const phase of [0, 0.01347, 1 / 3, 2 / 3, 0.8735, 1])
    assert.deepEqual(baked(phase), original.getPoint(phase).toArray())
})

test('adopted projection uses the actual non-default viewing axes and clipping', () => {
  const camera = new THREE.PerspectiveCamera(45, 1.6, 0.1, 100)
  camera.position.set(0, 0, 5)
  const bounds = { min: [-1.2, -0.1, 0] as Vec3, max: [1.2, 0.1, 0] as Vec3 }
  function read(up: Vec3) {
    camera.up.set(...up)
    camera.lookAt(0, 0, 0)
    camera.updateMatrixWorld(true)
    const projection = new THREE.Matrix4().multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse)
    const actual = readShotFraming(projection.elements, bounds)!
    assert.equal(actual.fit, true)
    const ny = [bounds.min[0], bounds.max[0]].flatMap((x) =>
      [bounds.min[1], bounds.max[1]].map((y) => new THREE.Vector3(x, y, 0).project(camera).y)
    )
    assert.ok(Math.abs(actual.height - (Math.max(...ny) - Math.min(...ny)) / 2) < 1e-12)
    return actual.height
  }
  assert.ok(read([1, 1, 0]) > read([0, 1, 0]) * 8)
  assert.equal(readShotFraming(new THREE.Matrix4().elements, { ...bounds, max: [1.2, 0.1, 3] })?.fit, false)
})

test('screen crop measures lost projected extent and never masks depth failure', () => {
  const identity = new THREE.Matrix4().elements
  const bounds = { min: [-1.5, -0.1, 0] as Vec3, max: [1.5, 0.1, 0] as Vec3 }
  const reading = readShotFraming(identity, bounds)!
  assert.equal(reading.fit, false)
  assert.equal(reading.depthFit, true)
  assert.ok(Math.abs(reading.crop - 1 / 3) < 1e-15)
  assert.equal(readShotFraming(identity, { ...bounds, max: [1.5, 0.1, 2] })?.depthFit, false)
})
