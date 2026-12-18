import test from 'node:test'
import assert from 'node:assert/strict'
import { createExposureWrites, validateStyleScope } from '../../packages/engine/authoring/src/shading/style.ts'

test('a scope has one exposure writer and separate receipts for each sample', () => {
  const ledger = createExposureWrites()
  const point = { id: 'linear-scene', scope: 'scene', stage: 'composite-pass', colorSpaceAfter: 'srgb' } as const
  ledger.register(point)
  assert.throws(() => ledger.register({ ...point, id: 'second' }), /linear-scene, second/)
  assert.throws(() => ledger.register({ ...point, id: 'absent', scope: undefined as never }), /missing writer or scope/)
  const sample = ledger.beginSample()
  assert.equal(sample.report()[0]?.applied, false)
  assert.throws(() => sample.apply(point.id, 'material-pass', () => 0), /no such writer/)
  assert.throws(
    () =>
      sample.apply(point.id, point.stage, () => {
        throw new Error('device loss')
      }),
    /device loss/
  )
  assert.equal(sample.report()[0]?.applied, false)
  assert.equal(
    sample.apply(point.id, point.stage, () => 17),
    17
  )
  assert.equal(sample.report()[0]?.applied, true)
  assert.throws(() => sample.apply(point.id, point.stage, () => 0), /already written/)
  assert.equal(ledger.beginSample().report()[0]?.applied, false)
})

test('style never defaults to a scene scope and subtitle is explicit', () => {
  assert.throws(
    () => validateStyleScope({ scope: undefined as never, gamut: 'srgb', amount: 1 }, 'subtitle'),
    /missing or unknown style scope/
  )
  const title = { scope: 'subtitle', gamut: 'srgb', amount: 0 } as const
  assert.deepEqual(validateStyleScope(title, 'station-label'), title)
})
