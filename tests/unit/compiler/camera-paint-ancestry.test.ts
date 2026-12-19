import assert from 'node:assert/strict'
import test from 'node:test'
import * as THREE from 'three'
import { paintAncestry, hasPaintAncestry } from '../../../packages/engine/compiler/src/adapters/paint-ancestry.ts'

test('moving a distant ancestor between subjects cannot certify a draw even when child parent and matrix match', () => {
  const scene = new THREE.Scene()
  const first = new THREE.Group(),
    second = new THREE.Group()
  scene.add(first, second)
  const inner = new THREE.Group()
  const mesh = new THREE.Mesh(new THREE.PlaneGeometry(1, 1))
  second.add(inner)
  inner.add(mesh)
  scene.updateMatrixWorld(true)
  const snapshot = paintAncestry(mesh, scene)!
  const painted = mesh.matrixWorld.toArray()
  const closest = mesh.parent
  assert.ok(hasPaintAncestry(mesh, scene, snapshot))
  first.attach(inner)
  scene.updateMatrixWorld(true)
  assert.equal(mesh.parent, closest)
  assert.deepEqual(mesh.matrixWorld.toArray(), painted)
  assert.equal(hasPaintAncestry(mesh, scene, snapshot), false)
  inner.removeFromParent()
  assert.equal(paintAncestry(mesh, scene), null)
})
