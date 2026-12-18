import assert from 'node:assert/strict'
import test from 'node:test'
import {
  frameBoundary,
  frameRateArg,
  mediaRate,
  movieTimescale
} from '../../../packages/engine/postprocess/src/media-clock.ts'

test('absolute NTSC frame boundaries share the same audio samples instead of accumulating rounded frame lengths', () => {
  const rate = mediaRate(30_000 / 1001)
  const edges = Array.from({ length: 6 }, (_, i) => frameBoundary(i, rate, 48_000, 'floor'))
  assert.equal(frameRateArg(30_000 / 1001), '30000/1001')
  assert.equal(frameRateArg(29.97), '2997/100')
  assert.deepEqual(edges, [0, 1601, 3203, 4804, 6406, 8008])
  assert.equal(5 * Math.round(48_000 / (30_000 / 1001)) - edges[5]!, 2)
  assert.equal(frameBoundary(12 * 24, mediaRate(24), 48_000), 576_000)
  assert.equal(movieTimescale(30_000 / 1001, 48_000), '240000')
  assert.throws(() => frameBoundary(Number.MAX_SAFE_INTEGER, mediaRate(24), 48_000), /unsafe track boundary/)
  assert.throws(() => mediaRate(Infinity), /invalid frame rate/)
})
