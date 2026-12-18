import assert from 'node:assert/strict'
import test from 'node:test'
import * as THREE from 'three'
import { resolveScale } from '@framegantry/authoring/internal'
import {
  fitObservedDistance,
  readShotFraming,
  type ObservedShotFraming
} from '../../../packages/engine/scene3d/src/camera/framing.ts'
import type { Vec3 } from '@framegantry/schema'

test('one observed-world solver moves the framing farther back in portrait only when the real box cannot fit', () => {
  const center: Vec3 = [8, -2, 5]
  const halfExtents: Vec3 = [1.7, 1, 0.25]
  const scale = resolveScale(
    { subjectHeight: 2, referenceHeight: 2, unit: 'meter', framing: 0.75 },
    {
      fov: 40,
      frameHeightPx: 1080
    }
  )
  const pose = { position: [0, 0, scale.distance] as Vec3, roll: 0, fov: scale.fov }
  const inspect = (aspect: number) => {
    const box: ObservedShotFraming[number] = { from: 0, to: 2, center, halfExtents, aspect, referenceUp: [0, 1, 0] }
    const distance = fitObservedDistance(pose, box, scale.framing)
    const camera = new THREE.PerspectiveCamera(scale.fov, aspect, 0.1, 100)
    camera.position.set(center[0], center[1], center[2] + distance)
    camera.lookAt(...center)
    camera.updateMatrixWorld()
    const min = center.map((v, axis) => v - halfExtents[axis]!) as Vec3
    const max = center.map((v, axis) => v + halfExtents[axis]!) as Vec3
    const projection = new THREE.Matrix4().multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse)
    const observed = readShotFraming(projection.elements, { min, max })!
    const y = [min[0], max[0]].flatMap((x) =>
      [min[1], max[1]].flatMap((y) => [min[2], max[2]].map((z) => new THREE.Vector3(x, y, z).project(camera).y))
    )
    assert.equal(observed.fit, true)
    assert.ok(Math.abs(observed.height - (Math.max(...y) - Math.min(...y)) / 2) < 1e-12)
    return { distance, height: observed.height }
  }
  const landscape = inspect(16 / 9)
  const portrait = inspect(9 / 16)
  assert.ok(Math.abs(landscape.height - 0.75) < 1e-12)
  assert.ok(portrait.height < 0.75)
  assert.ok(portrait.distance > landscape.distance)
})
