import test from 'node:test'
import assert from 'node:assert/strict'
import { waterTrack } from '../../../packages/engine/scene3d/src/motion.ts'
import { sampleWake } from '../../../packages/engine/scene3d/src/environment/wake.ts'

test('shallow wakes use adopted initial overlap, finite surface, and half-open exit across host FPS', () => {
  for (const fps of [24, 30, 60, 120]) {
    const track = waterTrack(
      'swimmer',
      'body',
      'water',
      [
        { frame: 0, position: [0, -0.125, 0] },
        { frame: fps, position: [1, -0.125, 0] },
        { frame: 2 * fps, position: [2, 0.125, 0] }
      ],
      0,
      fps
    )
    const source = track.contactSource('swim')
    const before = structuredClone(track.eventsIn(0, 2))
    const wakes = sampleWake(track.surfaceTimeline, 0.25, 0.25, ([x]) => x >= 0.5 && x <= 1.5)
    assert.deepEqual(
      wakes.map(({ seconds, emissionIndex }) => [seconds, emissionIndex]),
      [
        [0.5, 2],
        [0.75, 3],
        [1, 4],
        [1.25, 5]
      ]
    )
    assert.ok(wakes.every(({ contact }) => source.isInitialOverlap(contact)))
    assert.equal(track.entries.length, 1)
    assert.ok(source.isInitialOverlap(track.entries[0]!))
    assert.deepEqual(track.eventsIn(0, 2), before)
    assert.deepEqual(
      sampleWake(track.surfaceTimeline, 0.25, 0, () => true),
      []
    )
    assert.equal(track.eventsIn(0, 2).at(-1)?.kind, 'exit')
  }
})
