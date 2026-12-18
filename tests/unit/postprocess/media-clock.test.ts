import assert from 'node:assert/strict'
import test from 'node:test'
import {
  frameBoundary,
  frameAtOrAfterBoundary,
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

test('27/29 fps narration and mux boundaries agree exactly, including the rounded sample nearest each cut', () => {
  for (const fps of [27, 29]) {
    const rate = mediaRate(fps)
    for (let frame = 1; frame <= fps * 2; frame++) {
      const previous = frameBoundary(frame - 1, rate, 48_000)
      const start = frameBoundary(frame, rate, 48_000)
      assert.equal(frameAtOrAfterBoundary(previous + 1, rate, 48_000), frame)
      assert.equal(frameAtOrAfterBoundary(start, rate, 48_000), frame)
      assert.equal(frameAtOrAfterBoundary(start + 1, rate, 48_000), frame + 1)
    }
  }
  assert.equal(frameBoundary(2, mediaRate(27), 48_000), 3556)
  assert.equal(frameAtOrAfterBoundary(3556, mediaRate(27), 48_000), 2)
  assert.equal(frameBoundary(2, mediaRate(29), 48_000), 3310)
})
