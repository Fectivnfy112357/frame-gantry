import test from 'node:test'
import assert from 'node:assert/strict'
import { temporalStreamKey, temporalVerdict } from '../../packages/engine/compiler/src/adapters/temporal.ts'

const source = { seconds: 3, subsample: 1 }
const needed = [
  { seconds: 2.95, subsample: 0 },
  { seconds: 3, subsample: 0 }
]
const stream = {
  recordVersion: 'rec-3',
  segmentId: 'cut-right',
  instancePath: 'take/screen',
  shotId: 'station',
  viewVersion: 'locked-rig-20',
  timelineDigest: 'timing',
  samplingDigest: 'assets and quality'
}
const base = {
  stream,
  source,
  required: needed,
  cutAtSourceSeconds: 2,
  endAtSourceSeconds: 4,
  segmentFirst: false,
  requiresHistory: true,
  history: null
}

test('cold seek uses declared source-subsample prefix; same prepared stream equals continuous', () => {
  const cold = temporalVerdict(base)
  assert.equal(cold.usable, false)
  assert.deepEqual(cold.warmup, needed)
  assert.equal(cold.reason, 'cold-start')
  const prepared = { streamKey: cold.streamKey, samples: cold.warmup }
  assert.deepEqual(temporalVerdict({ ...base, history: prepared }), {
    usable: true,
    warmup: [],
    reason: 'ok',
    streamKey: cold.streamKey
  })
  assert.deepEqual(temporalVerdict({ ...base, history: { ...prepared, samples: [needed[0]!, source] } }).warmup, [
    needed[1]
  ])
})

test('cut, segment, view and instance identity prevent borrowing history; current-frame depth does not need history', () => {
  for (const changed of [
    { ...stream, segmentId: 'previous-delivery' },
    { ...stream, viewVersion: 'other-camera' },
    { ...stream, instancePath: 'right/screen' },
    { ...stream, samplingDigest: 'other assets' }
  ]) {
    const wrong = {
      streamKey: temporalStreamKey(changed, base.cutAtSourceSeconds, base.endAtSourceSeconds),
      samples: needed
    }
    const verdict = temporalVerdict({ ...base, segmentFirst: true, history: wrong })
    assert.equal(verdict.reason, 'segment-first')
    assert.deepEqual(verdict.warmup, needed)
  }
  const cut = temporalVerdict({
    ...base,
    cutAtSourceSeconds: 3,
    required: [],
    history: { streamKey: temporalStreamKey(stream, base.cutAtSourceSeconds, base.endAtSourceSeconds), samples: needed }
  })
  assert.equal(cut.reason, 'cut')
  assert.equal(cut.usable, false)
  assert.equal(temporalVerdict({ ...base, requiresHistory: false }).reason, 'not-required')
  assert.throws(() => temporalVerdict({ ...base, cutAtSourceSeconds: 3 }), /outside the current epoch/)
  assert.throws(() => temporalVerdict({ ...base, required: [source] }), /output being produced/)
})

test('recurring view identities do not borrow source samples from a different cut epoch', () => {
  // The stored times overlap both epochs: filtering by timestamp cannot establish ownership.
  const history = { streamKey: temporalStreamKey(stream, 1, base.endAtSourceSeconds), samples: needed }
  const resumed = temporalVerdict({ ...base, history })
  assert.equal(resumed.usable, false)
  assert.deepEqual(resumed.warmup, needed)
})

test('opposite view bindings retain their own exact source subsamples in either request order', () => {
  const reversed = [...needed].reverse()
  const left = { ...base, required: reversed }
  const right = {
    ...left,
    stream: { ...stream, shotId: 'destination', viewVersion: 'destination-view' },
    segmentFirst: true
  }
  const warmup = temporalVerdict(left).warmup
  assert.deepEqual(warmup, reversed)
  const history = {
    streamKey: temporalStreamKey(left.stream, left.cutAtSourceSeconds, left.endAtSourceSeconds),
    samples: warmup
  }
  for (const pair of [
    [left, right],
    [right, left]
  ]) {
    for (const query of pair) {
      const match = query === left
      const verdict = temporalVerdict({ ...query, history })
      assert.equal(verdict.usable, match)
      assert.deepEqual(verdict.warmup, match ? [] : reversed)
    }
  }
})

test('explicit prewarm refuses a required sample from the next shot, including its first subsample', () => {
  assert.throws(() => temporalVerdict({ ...base, required: [{ seconds: base.endAtSourceSeconds, subsample: 0 }] }), {
    code: 'E_DOMAIN_TEMPORAL_HISTORY'
  })
  assert.throws(() => temporalVerdict({ ...base, source: { seconds: base.endAtSourceSeconds, subsample: 0 } }), {
    code: 'E_DOMAIN_TEMPORAL_HISTORY'
  })
})
