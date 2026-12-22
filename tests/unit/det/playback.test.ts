import test from 'node:test'
import assert from 'node:assert/strict'
import { preparePlayback, type PlaybackSegment } from '@framegantry/det'

const span = (
  a: number,
  b: number,
  sourceStartSeconds: number,
  rate: number,
  reverseEvents?: PlaybackSegment['reverseEvents']
): PlaybackSegment => ({ outputFrames: [a, b], sourceStartSeconds, rate, reverseEvents })
const prepare = (segments: PlaybackSegment[], seconds = [2]) =>
  preparePlayback(
    segments,
    [0, 3],
    120,
    24,
    570,
    seconds.map((seconds) => ({ seconds }))
  )

test('按帧映射和反查共享同一源步。非零片头、不同帧率和变更调用方数组均不漂移', () => {
  for (const fps of [24, 29, 60])
    for (const start of [0, 0.1, 1 / 120]) {
      const frames: [number, number] = [282, 282 + fps]
      const segments = [{ outputFrames: frames, sourceStartSeconds: start, rate: 1 }]
      const clock = preparePlayback(segments, [0, 3], 120, fps, 400)
      frames[0] = 400
      segments[0]!.rate = 10
      for (let i = 0; i < fps; i++) {
        const actual = clock.at(282 + i)!
        const expected = (Math.round(start * 120) * fps + i * 120) / (120 * fps)
        assert.equal(actual.sourceSeconds, expected)
        assert.equal(actual.step, Math.floor((Math.round(start * 120) * fps + i * 120) / fps))
        assert.equal(actual.offsetSeconds, expected - actual.step / 120)
        assert.equal(clock.outputsAt(expected)[0]!.outputSeconds, (282 + i) / fps)
      }
    }
})
test('变速和连续停顿只在首次到达时分发。反查保留每个停顿区间和离开点', () => {
  const clock = prepare([span(0, 48, 0, 1), span(48, 54, 2, 0), span(54, 60, 2, 0), span(60, 108, 2, 0.5)])
  assert.deepEqual(clock.journal, [{ id: '0', segment: 1, sourceSeconds: 2, outputSeconds: 2 }])
  assert.deepEqual(clock.outputsAt(2), [
    { segment: 1, outputFrames: [48, 54] },
    { segment: 2, outputFrames: [54, 60] },
    { segment: 3, outputSeconds: 60 / 24 }
  ])
  assert.equal(clock.at(48)!.segment, 1)
  assert.equal(clock.at(60)!.segment, 3)
  assert.equal(clock.at(108), null)
  assert.deepEqual(prepare([span(0, 10, 2, 0)]).journal, [])
  const forward = prepare([span(282, 426, 0, 0.5)])
  assert.equal(forward.at(376)!.sourceSeconds, 47 / 24)
  assert.equal(forward.at(378.125)!.sourceSeconds, 96.125 / 48)
  assert.equal(forward.at(378 - 2 ** -44)!.step, 239)
  assert.equal(forward.at(378)!.step, 240)
  assert.equal(forward.outputsAt(2.0025)[0]!.outputSeconds, 378.12 / 24)
})
test('倒播左端纳入、右端排除，拒绝缺失策略、跳剪、折返和不可区分的相邻事件', () => {
  const reverse = prepare([span(12, 72, 2.5, -1, 'source')], [0, 2, 2.5])
  assert.deepEqual(
    reverse.journal.map((e) => [e.sourceSeconds, e.outputSeconds]),
    [
      [2.5, 0.5],
      [2, 1]
    ]
  )
  assert.deepEqual(reverse.outputsAt(0), [])
  assert.equal(reverse.at(24)!.sourceSeconds, 2)
  assert.deepEqual(prepare([span(12, 72, 2.5, -1, 'mute')]).journal, [])
  for (const segments of [
    [span(0, 72, 3, -1, 'source')],
    [span(0, 60, 2.5, -1)],
    [span(0, 24, 2, -1, 'mute'), span(24, 48, 1, -1, 'source')],
    [span(0, 24, 0, 1), span(24, 48, 1, -1, 'mute')],
    [span(0, 24, 0, 1), span(24, 48, 2, 1)],
    [span(0, 24, 0, 1), span(25, 48, 1, 1)]
  ]) {
    assert.throws(() => prepare(segments), /E_SOURCE_TIME/)
  }
  assert.throws(() => prepare([span(282, 354, 0, 1)], [1, 1 + Number.EPSILON]), /alias/)
})
