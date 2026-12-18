import test from 'node:test'
import assert from 'node:assert/strict'
import * as THREE from 'three'
import { PARTICLE_BUDGET } from '@framegantry/game'
import { waterTrack } from '../../../packages/engine/scene3d/src/motion/water-contact-track.ts'
import { mountSpray } from '../../../packages/engine/scene3d/src/environment/spray-mesh.ts'

test('adopted spray rejects over-budget overlaps before allocating any render resource', () => {
  const fps = 24
  const burst = (id: string, start: number) => {
    const track = waterTrack(
      id,
      'tip',
      'pond',
      [
        { frame: start, position: [1, 1, 0] },
        { frame: start + 24, position: [1, -1, 0] }
      ],
      0,
      fps
    )
    return { contacts: track.entries, source: track.contactSource('shot') }
  }
  const a = burst('a', 0)
  const b = burst('b', 0)
  let geometries = 0
  let materials = 0
  const realSphere = THREE.SphereGeometry
  const T = {
    ...THREE,
    SphereGeometry: class extends realSphere {
      constructor(...args: any[]) {
        super(...args)
        geometries++
      }
    }
  }
  const prepare = (sources: [typeof a, typeof b] | [typeof a] | [], count: number) =>
    mountSpray(T, sources, fps, count, 0.03, () => {
      materials++
      return new THREE.MeshBasicMaterial()
    })
  assert.throws(() => prepare([a], PARTICLE_BUDGET + 1), /E_GAME_PARTICLE_BUDGET/)
  assert.throws(() => prepare([a, b], PARTICLE_BUDGET / 2 + 1), /E_GAME_PARTICLE_BUDGET/)
  assert.equal(prepare([], 1), null)
  assert.equal(geometries, 0)
  assert.equal(materials, 0)
  const legal = prepare([a, burst('c', 48)], PARTICLE_BUDGET)!
  assert.equal(geometries, 1)
  assert.equal(materials, 1)
  legal.atSeconds(12 / fps)
  assert.equal(legal.root.count, PARTICLE_BUDGET)
  legal.atSeconds(24 / fps)
  assert.equal(legal.root.count, 0)
  legal.atSeconds(60 / fps)
  assert.equal(legal.root.count, PARTICLE_BUDGET)
  legal.atSeconds(12 / fps)
  assert.equal(legal.root.count, PARTICLE_BUDGET)
})

test('landed spray releases its reserved rows before a later burst and never reappears when seeking forward', () => {
  const fps = 120
  const burst = (id: string, start: number) => {
    const track = waterTrack(
      id,
      'tip',
      'pond',
      [
        { frame: start, position: [1, 1, 0] },
        { frame: start + fps, position: [1, -1, 0] }
      ],
      0,
      fps
    )
    return { contacts: track.entries, source: track.contactSource('shot') }
  }
  const count = PARTICLE_BUDGET
  // Impact speed is 2 m/s. Even the largest launch (< 61% of
  // impact speed) lands before 0.249 seconds, well below the old 0.408s envelope.
  const spray = mountSpray(
    THREE,
    [burst('first', 0), burst('second', 36)],
    fps,
    count,
    0.03,
    () => new THREE.MeshBasicMaterial()
  )!
  for (const [seconds, survivors] of [
    [0.5, count],
    [0.75, 0],
    [0.8, count],
    [1.05, 0],
    [0.75, 0],
    [0.5, count]
  ] as const) {
    spray.atSeconds(seconds)
    assert.equal(spray.root.count, survivors, 'source time ' + seconds)
  }
  assert.equal(spray.root.instanceMatrix.array.length, count * 16)
})
