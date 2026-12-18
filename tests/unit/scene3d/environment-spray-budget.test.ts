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
