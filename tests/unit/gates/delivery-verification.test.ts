import assert from 'node:assert/strict'
import test from 'node:test'
import { checkDecodedFrames, checkPresentation, checkPulses } from '@framegantry/validator'

const rate = { numerator: 29n, denominator: 1n }
const audioSamples = 4966 // 三帧 × 每秒 48000 个样本，按最近整数取整。
type Clock = Parameters<typeof checkPresentation>[0]
function clock(): Clock {
  return {
    streams: [
      { index: 0, codec_type: 'video', time_base: '1/29', start_pts: 0, duration_ts: 3 },
      {
        index: 1,
        codec_type: 'audio',
        time_base: '1/48000',
        start_pts: 0,
        duration_ts: audioSamples,
        sample_rate: '48000',
        channels: 2
      }
    ],
    packets: [
      ...[0, 2, 1].map((pts) => ({ stream_index: 0, pts, duration: 1 })),
      ...[-1024, 0, 1024, 2048, 3072, 4096].map((pts) => ({
        stream_index: 1,
        pts,
        dts: pts,
        duration: pts === 4096 ? 870 : 1024,
        ...(pts < 0
          ? { side_data_list: [{ side_data_type: 'Skip Samples', skip_samples: 1024, discard_padding: 0 }] }
          : {})
      }))
    ]
  }
}
test('29 帧每秒时展示窗逐包覆盖，排除预滚和尾部填充', () => {
  const read = (input: Clock) => checkPresentation(input, rate, 3, audioSamples)
  assert.equal(read(clock()).decodedSamples, 5120)
  for (const edit of [
    (v: Clock) => v.packets[1]!.pts--,
    (v: Clock) => v.packets[4]!.duration--,
    (v: Clock) => v.packets[5]!.pts++,
    (v: Clock) => v.packets[6]!.pts--,
    (v: Clock) => v.packets[7]!.dts!--,
    (v: Clock) => v.packets[3]!.side_data_list![0]!.skip_samples--,
    (v: Clock) => v.packets[3]!.side_data_list![0]!.discard_padding++,
    (v: Clock) => v.packets.at(-1)!.duration++,
    (v: Clock) => v.packets.splice(5, 1),
    (v: Clock) => v.streams[1]!.duration_ts++
  ]) {
    const input = clock()
    edit(input)
    assert.throws(() => read(input))
  }
})
test('29 帧每秒按独立样本点核对波形，不允许用补齐脉冲或重复窗口抵充', () => {
  const audio = new Float32Array(5120 * 2)
  audio[1655 * 2 + 1] = 0.5
  audio[5000 * 2] = 1
  const pulse = { sample: 1655, radius: 2, minPeak: 0.49 }
  const check = (...pulses: (typeof pulse)[]) => checkPulses(audio, 2, audioSamples, pulses)
  assert.deepEqual(check(), [])
  assert.equal(check(pulse)[0]?.at, 1655)
  assert.throws(() => check({ ...pulse, sample: 1658 }))
  assert.throws(() => check({ ...pulse, sample: 4965, radius: 100 }))
  assert.throws(() => check({ ...pulse, minPeak: 0 }))
  assert.throws(() => check(pulse, pulse))
})
test('逐帧允许相同画面，拒绝换图和漏帧', () => {
  const frames = [0, 1, 2].map((n) => [0, n, n, 1, 20, '1'.repeat(64)].join(',')).join('\n')
  assert.equal(checkDecodedFrames(frames, frames, 3).count, 3)
  assert.throws(() => checkDecodedFrames(frames, frames.replace('1111', '2111'), 3))
  assert.throws(() => checkDecodedFrames(frames, frames.split('\n')[0]!, 3))
})
