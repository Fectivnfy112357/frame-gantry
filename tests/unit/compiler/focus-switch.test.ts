import assert from 'node:assert/strict'
import test from 'node:test'
import {
  observedFocusSwitch,
  type SubmittedFocus
} from '../../../packages/engine/compiler/src/adapters/focus-switch.ts'

const foreground = { instancePath: 'cast', objectId: 'front', resultName: 'eye' }
const second = { ...foreground, objectId: 'other' }
const sample = (frame: number, subject: SubmittedFocus['subject'], scope = 'same-cut', cut = false) =>
  ({ frame, scope, cut, subject }) satisfies SubmittedFocus

test('observed focus switch records adjacent completed changes and unknown-to-qualified reacquisition', () => {
  assert.deepEqual(observedFocusSwitch(sample(0, second), sample(1, foreground)), {
    fromFrame: 0,
    frame: 1,
    from: second,
    to: foreground
  })
  assert.deepEqual(observedFocusSwitch(sample(1, foreground), sample(2, null)), {
    fromFrame: 1,
    frame: 2,
    from: foreground,
    to: null
  })
  assert.deepEqual(observedFocusSwitch(sample(2, null), sample(3, second)), {
    fromFrame: 2,
    frame: 3,
    from: null,
    to: second
  })
  assert.equal(observedFocusSwitch(sample(0, second), sample(1, { ...second })), null)
})

test('cold seek, jump, reverse, repeated and fractional reads cannot certify a focus switch', () => {
  assert.equal(observedFocusSwitch(undefined, sample(1, second)), null)
  for (const frame of [0, 1, 3, 1.5])
    assert.equal(observedFocusSwitch(sample(1, second), sample(frame, foreground)), null)
  assert.equal(observedFocusSwitch(sample(1, second), sample(2, foreground, 'another-shot')), null)
  assert.equal(observedFocusSwitch(sample(1, second), sample(2, foreground, 'same-cut', true)), null)
})
