import assert from 'node:assert/strict'
import { test } from 'node:test'
import { ballistic, prepareConstantAcceleration } from '../../../packages/engine/scene3d/src/motion/trajectory.ts'

test('the same source-time start, apex and landing are independent of frame rate and seek order', () => {
  for (const fps of [24, 30, 60, 120]) {
    const query = ballistic({
      initial: { position: [0, 0, 1], velocity: [4, 2, 0] },
      acceleration: [0, -8, 0],
      clock: { fps, instanceStartFrame: 2 * fps, projectSeconds: 2, localFrame: 0, validFrames: fps }
    })
    assert.deepEqual(query.at(2.5), { position: [2, 0, 1], velocity: [4, -2, 0] })
    const t = 5.5 / 24
    const fractional = query.at(2 + t)
    assert.ok(Math.abs(fractional.position[1] - (2 * t - 4 * t ** 2)) < 1e-14)
    assert.deepEqual(query.at(2), { position: [0, 0, 1], velocity: [4, 2, 0] })
    assert.deepEqual(query.at(2.25), { position: [1, 0.25, 1], velocity: [4, 0, 0] })
    assert.deepEqual(query.validRange, { startSeconds: 2, endSeconds: 3 })
    assert.throws(() => query.at(3), /E_TRAJECTORY_TIME/)
  }
})

test('trajectory validation and turning point do not read mutable caller vectors', () => {
  const initial: { position: [number, number, number]; velocity: [number, number, number] } = {
    position: [1, 2, 3],
    velocity: [0, 4, 0]
  }
  const acceleration: [number, number, number] = [0, -8, 0]
  const trajectory = prepareConstantAcceleration(initial, acceleration)
  initial.position[0] = 100
  acceleration[1] = -9
  assert.equal(trajectory.turningSeconds(1), 0.5)
  assert.equal(trajectory.turningSeconds(0), undefined)
  assert.deepEqual(trajectory.at(0.5), { position: [1, 3, 3], velocity: [0, 0, 0] })
  assert.throws(() => ballistic({ initial, acceleration, clock: undefined! }), /E_TRAJECTORY_CLOCK/)
  assert.throws(() => prepareConstantAcceleration(initial, [0, NaN, 0]), /E_TRAJECTORY_INPUT/)
  assert.throws(() => trajectory.at(Infinity), /E_TRAJECTORY_TIME/)
})
