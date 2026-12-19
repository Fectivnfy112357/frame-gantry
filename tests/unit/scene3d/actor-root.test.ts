import assert from 'node:assert/strict'
import test from 'node:test'
import * as T from 'three'
import { prepareCrowdRoot, prepareLinearActorRoot } from '../../../packages/engine/scene3d/src/motion/actor-root.ts'

test('the curved crowd root reports its true changing world velocity and holds after its authored motion', () => {
  const sample = prepareCrowdRoot(T, 'pedestrian', [4, 3, -2], 0.5, 1.9, [
    [0, 0, 0],
    [1, 1.5, 2],
    [3, 0, 2.4],
    [3.1, 0.8, 3.5]
  ])
  const vector = (seconds: number) => new T.Vector3(...sample.placementAt(seconds).placement.position)
  for (const seconds of [0.246, 0.584, 1.879, 2.163]) {
    const epsilon = 1e-6
    const velocity = vector(seconds + epsilon)
      .sub(vector(seconds - epsilon))
      .multiplyScalar(0.5 / epsilon)
    const state = sample.rootAt(seconds)
    assert.equal(state.objectId, 'pedestrian')
    assert.equal(state.seconds, seconds)
    assert.ok(velocity.distanceTo(new T.Vector3(...state.worldVelocity)) < 1e-6)
  }
  const first = sample.rootAt(0.246)
  const pre = sample.rootAt(-2)
  const post = sample.rootAt(12)
  assert.deepEqual(pre.position, [4, 3, -2])
  assert.deepEqual(pre.worldVelocity, [0, 0, 0])
  assert.deepEqual(post.worldVelocity, [0, 0, 0])
  assert.ok(new T.Vector3(...post.position).distanceTo(new T.Vector3(7.1, 3.8, 1.5)) < 1e-14)
  assert.equal(sample.placementAt(13).poseSeconds, sample.placementAt(12).poseSeconds)
  assert.deepEqual(sample.rootAt(0.246), first)
})

test('the source-second linear actor root preserves its origin, orientation and correct velocity', () => {
  const read = prepareLinearActorRoot(T, 'walker', [1, 2, 3], [5, 6, 13], Math.PI / 2, 3, 5)
  assert.deepEqual(read(4.25).position, [3.5, 4.5, 9.25])
  assert.deepEqual(read(4.25).worldVelocity, [2, 2, 5])
  const front = new T.Vector3(0, 0, 1).applyQuaternion(new T.Quaternion(...read(3).quaternion))
  assert.ok(front.distanceTo(new T.Vector3(1, 0, 0)) < 1e-14)
  assert.deepEqual(read(3).position, [1, 2, 3])
})

test('a finite subnormal crowd speed does not reject an otherwise valid path', () => {
  const read = prepareCrowdRoot(T, 'slow-walker', [1, 2, 3], 0, Number.MIN_VALUE, [
    [0, 0, 0],
    [0, 0, 2]
  ])
  assert.equal(read.placementAt(0.75).poseSeconds, 0.75)
  const sample = read.rootAt(0.75)
  assert.deepEqual(sample.worldVelocity, [0, 0, Number.MIN_VALUE])
  assert.deepEqual(sample.position, [1, 2, 3])
})

test('requesting an unrepresentable derivative fails without invalidating the usable placement', () => {
  const motion = prepareCrowdRoot(T, 'fast-walker', [0, 0, 0], 0, Number.MAX_VALUE, [
    [0, 0, 0],
    [0, 0, 0.01],
    [0, 0, 2]
  ])
  assert.deepEqual(motion.placementAt(0).placement.position, [0, 0, 0])
  assert.throws(() => motion.rootAt(0), /E_ROOT_TRAJECTORY/)
  assert.ok(Math.abs(motion.placementAt(1).placement.position[2] - 2) < 1e-14)
})
