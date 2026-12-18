import assert from 'node:assert/strict'
import { test } from 'node:test'
import * as T from 'three'
import { preparePropPlayback } from '../../../packages/engine/scene3d/src/character/prop-playback.ts'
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

test('constant acceleration rejects only a nonrepresentable state, not a cancelled intermediate product', () => {
  const m = Number.MAX_VALUE
  const t = prepareConstantAcceleration({ position: [-m, 0, 0], velocity: [m, 0, -m] }, [0, m, m])
  // x = -m + 2m; z velocity = -m + 2m; both are representable.
  const horizontal = prepareConstantAcceleration({ position: [-m, 0, 0], velocity: [m, 0, -m] }, [0, 0, m])
  assert.deepEqual(horizontal.at(2), { position: [m, 0, 0], velocity: [m, 0, m] })
  assert.throws(() => t.at(2), /E_TRAJECTORY_INPUT: unrepresentable sample/)
})

test('malformed vectors are named trajectory input errors rather than property-access failures', () => {
  assert.throws(
    () => prepareConstantAcceleration({ position: undefined!, velocity: [0, 0, 0] }, [0, 0, 0]),
    /E_TRAJECTORY_INPUT/
  )
})

test('the production release consumer draws a representable finite result after a nonzero handoff', () => {
  const root = new T.Group()
  const object = new T.Object3D()
  root.add(object)
  const m = Number.MAX_VALUE
  let supportReads = 0
  const motion = preparePropPlayback(T, {
    objectId: 'extreme-prop',
    worldRoot: root,
    object,
    from: 2,
    release: 3,
    to: 6,
    acceleration: [0, 0, m],
    attachedAt(seconds, side) {
      assert.equal(seconds, 3)
      assert.equal(side, 'left')
      supportReads++
      return {
        position: [-m, 0, 0],
        quaternion: [0, 0, 0, 1],
        worldVelocity: [m, 0, -m],
        worldAngularVelocity: [0, 0, 0]
      }
    }
  })
  for (const time of [5, 3, 5]) {
    motion.drawAt(time)
    assert.deepEqual(object.position.toArray(), [time === 3 ? -m : m, 0, 0])
    assert.deepEqual(object.quaternion.toArray(), [0, 0, 0, 1])
  }
  assert.equal(supportReads, 1)
})
