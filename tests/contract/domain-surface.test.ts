import test from 'node:test'
import assert from 'node:assert/strict'
import * as THREE from 'three'
import { surfaceHitSchema } from '@framegantry/schema'
import { raySurface, waterTrack } from '@framegantry/scene3d'

test('真实网格的表面命中被运动读取，未命中不伪造水平面', () => {
  const geometry = new THREE.BufferGeometry()
  geometry.setAttribute('position', new THREE.Float32BufferAttribute([-1, 0, -1, 0, 0, 1, 1, 0, -1], 3))
  geometry.setAttribute('normal', new THREE.Float32BufferAttribute([0, 1, 1, 0, 1, 1, 0, 1, 1], 3))
  const mesh = new THREE.Mesh(geometry, new THREE.MeshBasicMaterial())
  mesh.position.y = 2
  mesh.updateMatrixWorld()
  const hits = raySurface(THREE, 'surface', mesh, [0, 5, 0], [0, -1, 0], 5)
  assert.equal(hits.length, 1)
  const hit = surfaceHitSchema.parse(hits[0])
  assert.deepEqual(hit.worldPoint, [0, 2, 0])
  assert.deepEqual(hit.worldNormal, [0, 1, 0])
  assert.ok(Math.abs(hit.worldNormalSmooth[2] - Math.SQRT1_2) < 1e-7)
  assert.equal(hit.distance, 3)
  const fromBelow = raySurface(THREE, 'surface', mesh, [0, 0, 0], [0, 1, 0], 5)
  assert.equal(fromBelow.length, 1)
  assert.deepEqual(fromBelow[0]!.worldNormal, [0, 1, 0])
  mesh.material.side = THREE.BackSide
  assert.deepEqual(raySurface(THREE, 'surface', mesh, [0, 5, 0], [0, -1, 0], 5), hits)
  const track = waterTrack(
    'stone',
    'body',
    hit.surfaceId,
    [
      { frame: 0, position: [0, 3, 0] },
      { frame: 20, position: [0, 1, 0] }
    ],
    hit.worldPoint[1],
    20
  )
  assert.equal(track.entries[0]!.seconds, 0.5)
  assert.deepEqual(track.entries[0]!.worldPoint, hit.worldPoint)
  assert.deepEqual(raySurface(THREE, 'surface', mesh, [5, 5, 0], [0, -1, 0], 5), [])
  assert.deepEqual(raySurface(THREE, 'surface', mesh, [0, 5, 0], [0, -1, 0], 2), [])
  assert.throws(() => raySurface(THREE, 'surface', mesh, [0, 5, 0], [0, 0, 0], 5), /E_SURFACE_RAY/)
})
