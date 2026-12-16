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

test('同向射线不因方向分量的数值尺度改变有界世界命中', () => {
  const geometry = new THREE.PlaneGeometry(4, 4)
  const mesh = new THREE.Mesh(geometry)
  mesh.scale.set(-2, 3, 0.5)
  mesh.position.set(1, 0, 2)
  mesh.updateMatrixWorld()
  try {
    for (const scale of [1, 1e-200, 1e200]) {
      const direction = [0, 0, -scale] as [number, number, number]
      const hits = raySurface(THREE, 'plane', mesh, [1.5, 0.5, 5], direction, 4)
      assert.equal(hits.length, 1)
      assert.deepEqual(hits[0]!.worldPoint, [1.5, 0.5, 2])
      assert.equal(hits[0]!.distance, 3)
      assert.deepEqual(raySurface(THREE, 'plane', mesh, [1.5, 0.5, 5], direction, 2), [])
    }
  } finally {
    geometry.dispose()
    mesh.material.dispose()
  }
})

test('接触点使用同一个线段内根，不能从已舍入的绝对帧倒算位置', () => {
  const frame = 2 ** 52
  const track = waterTrack(
    'stone',
    'body',
    'surface',
    [
      { frame, position: [0, 3, 0] },
      { frame: frame + 2, position: [20, -5, 0] },
      { frame: frame + 4, position: [40, 3, 0] }
    ],
    0,
    1
  )
  const events = track.eventsIn(frame, frame + 4)
  assert.deepEqual(
    events.map((event) => [event.kind, event.crossingIndex, event.worldPoint]),
    [
      ['enter', 0, [7.5, 0, 0]],
      ['exit', 0, [32.5, 0, 0]]
    ]
  )
  assert.deepEqual(track.eventsIn(frame, events[1]!.seconds), [events[0]])
  assert.deepEqual(track.eventsIn(events[1]!.seconds, frame + 4), [events[1]])
})
