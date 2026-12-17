import { test } from 'node:test'
import assert from 'node:assert/strict'
import * as THREE from 'three'
import { releaseStateSchema, type Quat } from '@framegantry/schema'
import { attachedRigidFrame, releaseFromLeft } from '../../../packages/engine/scene3d/src/character/rigid-attachment.ts'

test('支撑局部附着随平台平移与转动，释放取道具原点左侧导数', () => {
  const turn = Math.SQRT1_2
  const quaternion: Quat = [0, 0, turn, turn]
  const expected = [0, 2, 0]
  const held = attachedRigidFrame(
    THREE,
    {
      position: [3, 4, 5],
      quaternion,
      worldVelocity: [1, 0, 0],
      worldAngularVelocity: [0, 0, 3]
    },
    {
      position: [2, 0, 0],
      quaternion: [0, 0, 0, 1],
      velocity: [2, 0, 0],
      angularVelocity: [0, 0, 1]
    }
  )
  assert.ok(held.position.every((v, i) => Math.abs(v - [3, 4, 5][i]! - expected[i]!) < 1e-12))
  assert.ok(held.worldVelocity.every((v, i) => Math.abs(v - [-5, 2, 0][i]!) < 1e-12))
  assert.deepEqual(held.worldAngularVelocity, [0, 0, 4])
  const released = releaseFromLeft('held-tool', 1.25, (time, side) => {
    assert.equal(time, 1.25)
    assert.equal(side, 'left')
    return held
  })
  assert.deepEqual(releaseStateSchema.parse(released), released)
  assert.deepEqual(released.position, held.position)
  assert.deepEqual(released.linearVelocity, held.worldVelocity)
  assert.notEqual(released.linearVelocity, held.worldVelocity)
})
