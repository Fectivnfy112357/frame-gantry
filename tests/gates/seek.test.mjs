import test from 'node:test'
import assert from 'node:assert/strict'
import { sampleFrames, compareSamples } from '../../src/tooling/scripts/seek-samples.mjs'

const plan = { durationFrames: 48, seed: 7, cuts: [{ frame: 10, endFrame: 15 }] }
const samples = sampleFrames(plan)
test('GT-G14-04 依赖历史调用次数的画面不能通过独立取帧比对', () => {
  const mount = () => {
    let draws = 0
    return (frame) => String(frame + draws++)
  }
  const draw = mount()
  const sequential = Array.from({ length: 48 }, (_, i) => draw(i))
  const independent = samples.map((frame) => ({ frame, hash: mount()(frame) }))
  assert.throws(() => compareSamples(sequential, samples, independent), /seek mismatch/)
})
test('GT-G14-05 漏末帧拒绝，同时覆盖转场两端', () => {
  assert.deepEqual(
    samples.filter((f) => [0, 10, 15, 47].includes(f)),
    [0, 10, 15, 47]
  )
  const reference = Array.from({ length: 48 }, (_, i) => String(i))
  const captures = samples.map((frame) => ({ frame, hash: String(frame) }))
  compareSamples(reference, samples, captures)
  assert.throws(() => compareSamples(reference, samples, captures.slice(0, -1)), /seek count/)
})
test('GT-G14-06 固定边界外再取 20 个不同帧，独立结果错一帧就失败', () => {
  const frames = sampleFrames(plan, 20)
  assert.equal(new Set(frames).size, 24)
  assert.deepEqual(frames, sampleFrames(plan, 20))
  const reference = Array.from({ length: 48 }, (_, i) => String(i))
  const captures = frames.map((frame) => ({ frame, hash: String(frame) }))
  captures[7].hash = 'bad'
  assert.throws(() => compareSamples(reference, frames, captures), /seek mismatch/)
})
