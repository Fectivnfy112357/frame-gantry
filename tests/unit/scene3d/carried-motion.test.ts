import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { test } from 'node:test'
import { prepareCarriedMotion, type RigidReader } from '../../../packages/engine/scene3d/src/motion/carried-motion.ts'
import type { Vec3 } from '@framegantry/schema'

const T: typeof import('three') = createRequire(import.meta.url)('three')
const zero: Vec3 = [0, 0, 0]

test('carried root takes one adopted read, including the exact boundary derivative and angular offset velocity', () => {
  const calls: [number, string][] = []
  const read: RigidReader = (seconds, side) => {
    calls.push([seconds, side])
    return {
      position: [seconds, 0, 0],
      quaternion: new T.Quaternion().setFromAxisAngle(new T.Vector3(0, 0, 1), Math.PI / 2).toArray(),
      worldVelocity: side === 'left' ? [1, 0, 0] : zero,
      worldAngularVelocity: [0, 0, 3]
    }
  }
  const offset: Vec3 = [2, 0, 0]
  const carried = prepareCarriedMotion(T, read, offset)
  offset[0] = 9
  const right = carried(3, 'right')
  const left = carried(3, 'left')
  assert.deepEqual(calls, [
    [3, 'right'],
    [3, 'left']
  ])
  assert.deepEqual(right.position, left.position)
  assert.ok(Math.abs(right.position[0] - 3) < 1e-14)
  assert.ok(Math.abs(right.position[1] - 2) < 1e-14)
  assert.ok(Math.abs(right.worldVelocity[0] + 6) < 1e-14)
  assert.ok(Math.abs(left.worldVelocity[0] + 5) < 1e-14)
  assert.deepEqual(right.worldAngularVelocity, [0, 0, 3])
  assert.deepEqual(carried(3, 'right'), right)
  assert.throws(() => carried(NaN, 'right'), /E_CARRIED_MOTION/)
})
