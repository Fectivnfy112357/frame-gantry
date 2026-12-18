import assert from 'node:assert/strict'
import { test } from 'node:test'
import { motionSolve } from '../../packages/engine/authoring/src/solve.ts'
import { motionDocSchema } from '../../packages/engine/schema/src/docs/motion.ts'
import { SCHEMA_VERSION } from '../../packages/engine/schema/src/version.ts'

const clock = (localFrame: number) => ({
  fps: 24,
  localFrame,
  instanceStartFrame: 0,
  projectSeconds: localFrame / 24,
  validFrames: 72
})
const keys = (a: number, b: number) => [
  { at: 0, value: a },
  { at: 24, value: b }
]

test('in-memory scalar solve carries positions, turns and overshoot without normalized output clipping', () => {
  const tracks = [
    { target: 'x', keys: keys(-3, 1) },
    { target: 'rotation', keys: keys(0, 2 * Math.PI) },
    { target: 'rise', keys: keys(0, 1), interp: 'spring' as const }
  ]
  assert.deepEqual(motionSolve({ tracks }, clock(0)), { x: -3, rotation: 0, rise: 0 })
  assert.deepEqual(motionSolve({ tracks }, clock(24)), { x: 1, rotation: 2 * Math.PI, rise: 1 })
  const overshoot = 1 + (1.70158 - 2.70158 / 2) / 4
  assert.ok(Math.abs(motionSolve({ tracks }, clock(12)).rise! - overshoot) < 1e-15)
  assert.equal(motionSolve({ tracks }, clock(6)).x, -2)
  assert.equal(motionSolve({ tracks }, clock(12)).rotation, Math.PI)
})

test('stored asset key range stays frozen and invalid scalar inputs identify their track', () => {
  const document = { kind: 'motion', id: 'opacity-unit-proof', schemaVersion: SCHEMA_VERSION, variants: {} }
  const normal = { target: 'opacity', keys: keys(0, 1) }
  assert.ok(motionDocSchema.safeParse({ ...document, tracks: [normal] }).success)
  for (const outOfRange of [-0.5, 1.5]) {
    const result = motionDocSchema.safeParse({ ...document, tracks: [{ ...normal, keys: keys(0, outOfRange) }] })
    assert.equal(result.success, false)
    if (!result.success) assert.deepEqual(result.error.issues[0]?.path, ['tracks', 0, 'keys', 1, 'value'])
  }
  assert.throws(
    () => motionSolve({ tracks: [normal, { target: 'bad', keys: keys(0, NaN) }] }, clock(0)),
    /E_AUTHORING_SOLVE_VALUE.*tracks\/1\/keys\/1/
  )
})
