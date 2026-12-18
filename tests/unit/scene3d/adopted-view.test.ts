import assert from 'node:assert/strict'
import test from 'node:test'
import * as THREE from 'three'
import { adoptedView } from '../../../packages/engine/compiler/src/adapters/adopted-view.ts'

test('independent draft and final views allow a repeated seek but refuse late pose and projection writes', () => {
  const draft = new THREE.PerspectiveCamera()
  const final = draft.clone()
  const seal = adoptedView(final, 'scene/chip')
  const seek = () => {
    final.copy(draft, false)
    final.position.set(5, 0, 10)
    final.lookAt(0, 0, 0)
    final.updateMatrixWorld(true)
    seal.publish()
  }
  seek()
  draft.position.set(900, 900, 900)
  const reference = seal.read().matrixWorld.toArray()
  assert.equal(seal.read().position.x, 5)
  final.position.x = 6
  assert.throws(() => seal.read(), /E_DOMAIN_CAMERA_LATE_WRITE:.*scene\/chip/)
  seek()
  assert.deepEqual(seal.read().matrixWorld.toArray(), reference)
  final.projectionMatrix.elements[0] += 1
  assert.throws(() => seal.read(), /E_DOMAIN_CAMERA_LATE_WRITE/)
  seek()
  assert.deepEqual(seal.read().matrixWorld.toArray(), reference)
})
