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
  const impossible = prepareSupportConstraint(T, 'walker', { ...input, rootHeight: 2 })
  const seconds = 0.375
  const rotatedSupport = {
    position: [5, 1.4, -2] as Vec3,
    quaternion: new T.Quaternion().setFromAxisAngle(yAxis, Math.PI / 2).toArray() as Quat,
    worldVelocity: zero,
    worldAngularVelocity: zero
  }
  const root = carriedRootInFrame(T, rotatedSupport, impossible.rootOffset)
  const checkRefusal = () => {
    assert.throws(
      () => impossible.sample(seconds, root, rotatedSupport),
      (error: unknown) => {
        const message = String(error)
        assert.match(message, /E_SUPPORT_REACH: walker/)
        const why = JSON.parse(message.slice(message.indexOf('{')))
        assert.equal(why.satisfied, false)
        assert.equal(why.actualKind, 'nearest-geometric-candidate')
        assert.equal(why.space, 'world')
        assert.equal(why.seconds, seconds)
        assert.deepEqual(why.target, rotatedSupport.position)
        const actual = new T.Vector3().fromArray(why.actual)
        const target = new T.Vector3(...rotatedSupport.position)
        assert.ok(Math.abs(why.distance - actual.distanceTo(target)) < 1e-12)
        assert.ok(Math.abs(why.distance - (Math.hypot(1.96, 0.12) - 0.802)) < 1e-12)
        const relative = actual
          .sub(new T.Vector3(...root.position))
          .applyQuaternion(new T.Quaternion(...root.quaternion).invert())
          .sub(new T.Vector3(...input.proximal))
          .sub(new T.Vector3(...input.terminal))
        assert.ok(Math.abs(relative.length() - 0.802) < 1e-12)
        return true
      }
    )
  }
  checkRefusal()
  at(0.625)
  checkRefusal()
})
