import test from 'node:test'
import assert from 'node:assert/strict'
import { waterTrack } from '../../../packages/engine/scene3d/src/motion/water-contact-track.ts'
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

test('piecewise motion owns its prepared keys; environment queries cannot change a contact or advance a clock', () => {
  const keys = [
    { frame: 8, position: [0, 1, 0] as [number, number, number] },
    { frame: 12, position: [4, -1, 0] as [number, number, number] },
    { frame: 16, position: [12, -1, 0] as [number, number, number] }
  ]
  const track = waterTrack('actor', 'root', 'flood', keys, 0, 4)
  const original = track.eventsIn(2, 4)
  assert.deepEqual(
    original.map((e) => [e.seconds, e.worldPoint, e.relativeVelocity]),
    [[2.5, [2, 0, 0], [4, -2, 0]]]
  )
  const adopted = track.contactSource('act')
  const early = sampleWake(track.surfaceTimeline, 0.25, 1, () => true)
  assert.equal(early.length, 6)
  assert.equal(early[0]?.contact, original[0])
  const mutableSample = track.trajectoryAt(3.5)
  assert.deepEqual(mutableSample, { position: [8, -1, 0], velocity: [8, 0, 0] })
  mutableSample.position[0] = 99
  keys[1]!.position[0] = 99
  keys[2]!.frame = 20
  assert.deepEqual(track.trajectoryAt(2.25), { position: [1, 0.5, 0], velocity: [4, -2, 0] })
  assert.deepEqual(track.trajectoryAt(3.5), { position: [8, -1, 0], velocity: [8, 0, 0] })
  assert.deepEqual(track.eventsIn(2, 2.5), [])
  assert.deepEqual(track.eventsIn(2.5, 4), original)
  assert.deepEqual(
    sampleWake(track.surfaceTimeline, 0.25, 1, () => true),
    early
  )
  assert.throws(() => track.trajectoryAt(4), /E_TRAJECTORY_TIME/)
  assert.throws(() => adopted.isInitialOverlap({ ...original[0]!, worldPoint: [99, 0, 0] }), /E_WATER_EVENT_ORIGIN/)
})
