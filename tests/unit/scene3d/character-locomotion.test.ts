import assert from 'node:assert/strict'
import test from 'node:test'
import * as T from 'three'
import type { Quat, Vec3 } from '@framegantry/schema'
import { prepareSupportConstraint } from '../../../packages/engine/scene3d/src/character/support-pose.ts'
import { carriedRootInFrame } from '../../../packages/engine/scene3d/src/motion/carried-motion.ts'
import { attachedRigidFrame } from '../../../packages/engine/scene3d/src/character/rigid-attachment.ts'

const yAxis = new T.Vector3(0, 1, 0)
const zero: Vec3 = [0, 0, 0]

test('moving platform keeps a noncentral foot on the same local mark across rotation and out-of-order sampling', () => {
  const input = {
    proximal: [0.08, 0, 0] as Vec3,
    first: 0.414,
    second: 0.388,
    terminal: [0, -0.04, 0.05] as Vec3,
    rootHeight: 0.7,
    rootForward: 0.07
  }
  const constraint = prepareSupportConstraint(T, 'walker', input)
  const mark: Vec3 = [0.51, 0, -0.39]
  function at(seconds: number) {
    const angle = (seconds * Math.PI) / 2
    const support = attachedRigidFrame(
      T,
      {
        position: [seconds, 0, 0],
        quaternion: new T.Quaternion().setFromAxisAngle(yAxis, angle).toArray() as Quat,
        worldVelocity: [1, 0, 0],
        worldAngularVelocity: [0, Math.PI / 2, 0]
      },
      { position: mark, quaternion: [0, 0, 0, 1], velocity: zero, angularVelocity: zero }
    )
    const root = carriedRootInFrame(T, support, constraint.rootOffset)
    const pose = constraint.sample(seconds, root, support)
    assert.throws(
      () => constraint.sample(seconds, { ...root, position: [0, 0, 0] }, support),
      /walker.*root and support disagree/
    )
    const actual = pose.endpoints[0]!
    const expected = [
      seconds + Math.cos(angle) * mark[0] + Math.sin(angle) * mark[2],
      0,
      -Math.sin(angle) * mark[0] + Math.cos(angle) * mark[2]
    ]
    actual.worldPoint.forEach((point, i) => assert.ok(Math.abs(point - expected[i]!) < 1e-12))
    const expectedVelocity = [1 + (Math.PI / 2) * expected[2]!, 0, -(Math.PI / 2) * (expected[0]! - seconds)]
    actual.worldVelocity.forEach((component, i) => assert.ok(Math.abs(component - expectedVelocity[i]!) < 1e-12))
    return actual
  }
  const middle = at(12 / 24)
  at(24 / 24)
  at(1 / 24)
  assert.deepEqual(at(30 / 60), middle)
  assert.throws(
    () => prepareSupportConstraint(T, 'walker', { ...input, rootHeight: 2 }),
    (error: unknown) => {
      const message = String(error)
      assert.match(message, /E_SUPPORT_REACH: walker/)
      const { space, actualKind, target, actual, distance } = JSON.parse(message.slice(message.indexOf('{')))
      assert.equal(actualKind, 'nearest-geometric-candidate')
      assert.equal(space, 'proximal-local')
      assert.ok(Math.abs(target[1] + 1.96) < 1e-12)
      assert.ok(Math.abs(target[2] + 0.12) < 1e-12)
      assert.ok(Math.abs(Math.hypot(...actual) - 0.802) < 1e-12)
      assert.ok(Math.abs(distance - (Math.hypot(1.96, 0.12) - 0.802)) < 1e-12)
      return true
    }
  )
})
