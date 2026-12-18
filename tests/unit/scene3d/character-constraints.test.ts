import assert from 'node:assert/strict'
import test from 'node:test'
import * as T from 'three'
import { solveGaze } from '../../../packages/engine/scene3d/src/character/gaze.ts'
import {
  limitJointAngle,
  prepareConstraintWindows
} from '../../../packages/engine/scene3d/src/character/constraint-window.ts'

test('incompatible same-priority hard constraints report the same targets and overlap in either order', () => {
  const a = {
    id: 'left',
    joint: 'left-hand',
    kind: 'grip',
    from: 0.1,
    to: 0.6,
    priority: 2,
    target: 'bar',
    hard: true
  } as const
  const b = { ...a, id: 'right', from: 0.3, to: 0.8, target: 'prop' }
  const diagnostic = (x: Array<typeof a | typeof b>) => {
    try {
      prepareConstraintWindows('actor', x)
    } catch (error) {
      return String(error)
    }
    assert.fail('conflict was accepted')
  }
  assert.equal(diagnostic([a, b]), diagnostic([b, a]))
  assert.match(diagnostic([a, b]), /bar.*prop.*0\.3,0\.6/)
})

test('gaze cannot displace support or grip priority, and the half-open constraint ends in local seconds', () => {
  const base = { joint: 'hand', priority: 0, from: 0, to: 1, target: 'bar', hard: true } as const
  const at = prepareConstraintWindows('actor', [
    { ...base, id: 'a', kind: 'gaze', priority: 99, target: 'camera', hard: false },
    { ...base, id: 'z', kind: 'support', target: 'floor' },
    { ...base, id: 'b', kind: 'grip' }
  ])
  assert.deepEqual(
    at(0.9).map(({ id }) => id),
    ['z', 'b', 'a']
  )
  assert.deepEqual(at(1), [])
  assert.deepEqual(
    at(0).map(({ id }) => id),
    ['z', 'b', 'a']
  )
  assert.deepEqual(limitJointAngle('actor', 'elbow', 3, [-2, 1]), { angle: 1, residual: 2 })
})

test('a target behind the performer exhausts only its allowed joints and reports the remaining turn', () => {
  const result = solveGaze(
    T,
    'actor',
    [0, 0, -1],
    [
      { joint: 'neck', yaw: 0.3, pitch: 0.1 },
      { joint: 'head', yaw: 0.6, pitch: 0.4 }
    ]
  )
  assert.deepEqual([...result.rotations.keys()], ['neck', 'head'])
  assert.ok(Math.abs(result.rotations.get('neck')!.yaw + result.rotations.get('head')!.yaw - 0.9) < 1e-15)
  assert.ok(Math.abs(result.unmetAngle - (Math.PI - 0.9)) < 1e-15)
  assert.throws(() => solveGaze(T, 'actor', [0, 0, 0], []), /actor.*degenerate/)
  assert.throws(() => solveGaze(T, 'actor', [1, 0, 0], []), /actor.*limits/)
})

test('rotating offset handover has one owner and preserves the exact world pose at release', async () => {
  const { prepareHandoff, prepareOwnership } =
    await import('../../../packages/engine/scene3d/src/character/interaction.ts')
  const { attachedRigidFrame } = await import('../../../packages/engine/scene3d/src/character/rigid-attachment.ts')
  const z = new T.Vector3(0, 0, 1)
  const hand = (x: number, yaw: number) => ({
    position: [x, 0, 0] as [number, number, number],
    quaternion: new T.Quaternion().setFromAxisAngle(z, yaw).toArray() as [number, number, number, number],
    worldVelocity: [1, 0, 0] as [number, number, number],
    worldAngularVelocity: [0, 0, 0] as [number, number, number]
  })
  const old = (t: number) =>
    attachedRigidFrame(T, hand(t, Math.PI / 4), {
      position: [1, 0, 0],
      quaternion: [0, 0, 0, 1],
      velocity: [0, 0, 0],
      angularVelocity: [0, 0, 0]
    })
  const newHand = (t: number) => hand(t + 2, -Math.PI / 3)
  const transfer = 0.004
  const carried = prepareHandoff(T, 'prop', transfer, old, newHand)
  const at = prepareOwnership('prop', [
    { id: 'receiver', from: transfer, to: 1, read: carried },
    { id: 'giver', from: 0, to: transfer, read: old }
  ])
  const left = at(transfer, 'left')
  const right = at(transfer, 'right')
  assert.equal(left.owner, 'giver')
  assert.equal(right.owner, 'receiver')
  assert.ok(new T.Vector3(...left.frame.position).distanceTo(new T.Vector3(...right.frame.position)) < 1e-12)
  assert.ok(new T.Quaternion(...left.frame.quaternion).angleTo(new T.Quaternion(...right.frame.quaternion)) < 1e-7)
  assert.equal(at(0.9, 'right').owner, 'receiver')
  assert.equal(at(0.001, 'right').owner, 'giver')
  assert.throws(
    () =>
      prepareOwnership('prop', [
        { id: 'a', from: 0, to: 0.005, read: old },
        { id: 'b', from: transfer, to: 1, read: carried }
      ]),
    /prop.*overlap/
  )
})
