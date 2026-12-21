import assert from 'node:assert/strict'
import test from 'node:test'
import {
  createSubmittedFocusHistory,
  type SubmittedFocus
} from '../../../packages/engine/compiler/src/adapters/focus-switch.ts'

const foreground = { instancePath: 'cast', objectId: 'front', resultName: 'eye' }
const second = { ...foreground, objectId: 'other' }
const sample = (frame: number, subject: SubmittedFocus['subject'], scope = 'same-shot', first = 0) =>
  ({
    frame,
    scope,
    sourceSeconds: frame / 24,
    epochStartSeconds: first / 24,
    predecessorSeconds: frame - 1 < first ? null : (frame - 1) / 24,
    subject
  }) satisfies SubmittedFocus

test('observed focus switch records adjacent completed changes and unknown-to-qualified reacquisition', () => {
  const history = createSubmittedFocusHistory()
  assert.equal(history.begin()(sample(0, second))(), null)
  assert.deepEqual(history.begin()(sample(1, foreground))(), {
    fromFrame: 0,
    frame: 1,
    from: second,
    to: foreground
  })
  assert.deepEqual(history.begin()(sample(2, null))(), {
    fromFrame: 1,
    frame: 2,
    from: foreground,
    to: null
  })
  assert.deepEqual(history.begin()(sample(3, second))(), {
    fromFrame: 2,
    frame: 3,
    from: null,
    to: second
  })
  assert.equal(history.begin()(sample(4, { ...second }))(), null)
})

test('cold seek, jump, reverse, repeated and fractional reads cannot certify a focus switch', () => {
  const history = createSubmittedFocusHistory()
  assert.equal(history.begin()(sample(1, second))(), null)
  for (const frame of [0, 1, 3, 1.5]) {
    history.begin()(sample(1, second))()
    assert.equal(history.begin()(sample(frame, foreground))(), null)
  }
  history.begin()(sample(1, second))()
  assert.equal(history.begin()(sample(2, foreground, 'another-shot'))(), null)
  history.begin()(sample(1, second))()
  assert.equal(history.begin()(sample(2, foreground, 'same-shot', 2))(), null)
})

test('another delivery mount cannot borrow a matching shot sample; failed staging preserves the accepted predecessor', () => {
  const left = createSubmittedFocusHistory()
  const right = createSubmittedFocusHistory()
  left.begin()(sample(2, second))()
  assert.equal(right.begin()(sample(3, foreground))(), null)
  assert.deepEqual(left.begin()(sample(3, foreground))(), {
    fromFrame: 2,
    frame: 3,
    from: second,
    to: foreground
  })
  // A rejected publication does not replace the successfully shown frame 3.
  const failed = left.begin()(sample(4, null))
  left.abort()
  assert.throws(() => failed(), { code: 'E_DOMAIN_TEMPORAL_HISTORY' })
  assert.deepEqual(left.begin()(sample(4, second))(), {
    fromFrame: 3,
    frame: 4,
    from: foreground,
    to: second
  })
  const pending = left.begin()(sample(5, foreground))
  left.clear()
  assert.throws(() => pending(), { code: 'E_DOMAIN_TEMPORAL_HISTORY' })
  assert.equal(left.begin()(sample(5, foreground))(), null)
})

test('adopted focus cannot use an adjacent sample scoped to another cut epoch with the same shot binding', () => {
  const focus = createSubmittedFocusHistory()
  // Both draws are on adjacent source frames and share caller scope, but
  // the first was produced under a different cut origin.
  assert.equal(focus.begin()(sample(3, second, 'same-shot', 2))(), null)
  assert.equal(focus.begin()(sample(4, foreground, 'same-shot', 1))(), null)
  assert.deepEqual(focus.begin()(sample(5, second, 'same-shot', 1))(), {
    fromFrame: 4,
    frame: 5,
    from: foreground,
    to: second
  })
})

test('only a successfully submitted blank output retires the surviving predecessor', () => {
  const history = createSubmittedFocusHistory()
  history.begin()(sample(1, second))()
  const failed = history.begin()(null)
  history.abort()
  assert.throws(() => failed(), { code: 'E_DOMAIN_TEMPORAL_HISTORY' })
  assert.equal(history.begin()(sample(2, foreground))()?.fromFrame, 1)
  history.begin()(null)()
  assert.equal(history.begin()(sample(3, second))(), null)
})
