import assert from 'node:assert/strict'
import test from 'node:test'
import * as THREE from 'three'
import type { Vec3 } from '@framegantry/schema'
import { bindStanceGaze, type StanceGaze } from '../../../packages/engine/scene3d/src/character/gaze.ts'

const zero = [0, 0] as const
const axes = (pitch: number, yaw = 0) => [[-pitch, pitch], [-yaw, yaw], zero] as const

function fixture(target: Vec3, headLimits: StanceGaze['rig']['head'], neckLimits?: StanceGaze['rig']['head']) {
  const root = new THREE.Group()
  const neck = new THREE.Bone()
  const head = new THREE.Bone()
  root.add(neck)
  neck.add(head)
  head.position.y = 1
  const gaze = bindStanceGaze(
    THREE,
    'actor',
    root,
    head,
    {
      target,
      rig: { head: headLimits, ...(neckLimits && { neck: { joint: 'neck', limits: neckLimits } }) }
    },
    [0, 2],
    undefined,
    () => neck
  )
  return (seconds = 1) => {
    const applied = gaze.prepare(seconds, { position: [0, 0, 0], quaternion: [0, 0, 0, 1] })
    head.quaternion.copy(applied.rotations.head).normalize()
    const rotations: Record<string, InstanceType<typeof THREE.Quaternion>> = applied.rotations
    if (rotations.neck) neck.quaternion.copy(rotations.neck).normalize()
    return applied.report?.()
  }
}

test('head at eye height sees a nearby target without a gratuitous neck turn', () => {
  const report = fixture([0, 1, 0.1], axes(0.1), axes(1.5))()!
  assert.equal(report.radians, 0)
  assert.equal(report.satisfied, true)
  assert.equal(Math.hypot(...report.joints![0]!.applied), 0)
  assert.deepEqual(report.actualDirection, [0, 0, 1])
})

test('off-axis sightline uses an actually necessary neck turn; reads are deterministic after seek', () => {
  const target: Vec3 = [2, 1, 2]
  const run = fixture(target, axes(0, 0.1), axes(0, 1))
  const report = run()!
  assert.equal(report.satisfied, true)
  assert.ok(report.joints![0]!.applied[1] > 0.68)
  assert.ok(report.joints![0]!.applied[1] <= 1)
  assert.ok(report.joints![1]!.applied[1] <= 0.1)
  assert.equal(run(2), undefined)
  assert.deepEqual(run(), report)
  const headOnly = fixture(target, axes(0, 0.1))()!
  assert.equal(headOnly.satisfied, false)
  assert.equal(headOnly.joints, undefined)
  assert.ok(headOnly.radians > 0.68)
})

test('unreachable native target reports actual residual without exceeding either joint bound', () => {
  const report = fixture([2, 1, 2], axes(0, 0.1), axes(0, 0.2))()!
  assert.equal(report.satisfied, false)
  assert.ok(Math.abs(report.radians - (Math.PI / 4 - 0.3)) < 1e-10)
  assert.equal(report.joints![0]!.applied[1], 0.2)
  assert.equal(report.joints![1]!.applied[1], 0.1)
})
