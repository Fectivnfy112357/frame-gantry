import { EaseError } from './ease.ts'
import { sampleIndexAt } from './source-time.ts'
import { binary64Units as units, roundBinary64Ratio as ratio } from './binary64.ts'

export type PlaybackSegment = {
  outputFrames: readonly [number, number]
  sourceStartSeconds: number
  rate: number
  reverseEvents?: 'mute' | 'source'
}

function refuse(detail: string): never {
  throw new EaseError('E_SOURCE_TIME', detail)
}

// 源步整点和帧整点只在能原样往返时恢复有理数，其余保留精确的二进制值。
// 输出帧直接作差，避开把两个大的片头秒数相减造成的低位损失。
function mapping(a: number, from: number, rate: number, hz: number, fps: number) {
  const one = units(1),
    frames = units(fps),
    r = units(rate),
    start = units(a)
  function point(s: number) {
    for (const grid of [hz, fps]) {
      const index = Math.round(s * grid)
      if (Number.isSafeInteger(index) && index / grid === s) return [units(index), units(grid)] as const
    }
    return [units(s), one] as const
  }
  const [s, d] = point(from)
  function sourceAt(frame: number) {
    if (frame === a || rate === 0) return from
    return ratio(s * frames * one + (units(frame) - start) * r * d, d * frames * one)
  }
  function outputAt(seconds: number) {
    if (seconds === from) return a / fps
    const [value, den] = point(seconds)
    const scale = den * d * r
    const time = ratio(start * scale + (value * d - s * den) * one * frames, frames * scale)
    // 仅同一精确采样值恢复输出帧界。附近的其它事件不能共享该输出时刻。
    const frame = Math.round(time * fps)
    if (Number.isSafeInteger(frame) && sourceAt(frame) === seconds) return frame / fps
    const subframe = time * fps
    if (Number.isFinite(subframe) && sourceAt(subframe) === seconds) return subframe / fps
    return time
  }
  return { sourceAt, outputAt }
}

/** 同一播放允许连续变速和停顿。重播、跳剪与反向折返各自拥有独立的时钟。 */
export function preparePlayback(
  segments: readonly PlaybackSegment[],
  range: readonly [number, number],
  hz: number,
  fps: number,
  durationFrames: number,
  events: readonly { seconds: number }[] = []
) {
  const [u, v] = range
  if (
    !segments.length ||
    !(u >= 0 && v > u) ||
    !Number.isFinite(fps) ||
    fps <= 0 ||
    !Number.isSafeInteger(durationFrames) ||
    durationFrames <= 0
  )
    refuse('invalid playback or source range')
  sampleIndexAt(u, hz)
  sampleIndexAt(v, hz)
  let end: number | undefined
  let previous: number | undefined
  let direction = 0
  let policy: PlaybackSegment['reverseEvents']
  const intervals = Array.from(segments, ({ outputFrames: [a, b], sourceStartSeconds: from, rate, reverseEvents }) => {
    if (
      !Number.isSafeInteger(a) ||
      !Number.isSafeInteger(b) ||
      a < 0 ||
      b <= a ||
      b > durationFrames ||
      (end !== undefined && end !== a) ||
      !(a / fps < b / fps) ||
      !Number.isFinite(b / fps)
    )
      refuse('nonadjacent, out of range or unrepresentable output frames')
    if (reverseEvents !== undefined) {
      if ((reverseEvents !== 'source' && reverseEvents !== 'mute') || (policy && policy !== reverseEvents))
        refuse('inconsistent reverse event policy')
      policy = reverseEvents
    }
    if (
      !Number.isFinite(rate) ||
      (rate < 0 && !reverseEvents) ||
      (rate !== 0 && direction && direction !== Math.sign(rate))
    )
      refuse('invalid direction or missing reverse policy')
    if (rate !== 0) direction = Math.sign(rate)
    if (!(u <= from && from < v)) refuse('invalid source start')
    const { sourceAt, outputAt } = mapping(a, from, rate, hz, fps)
    const to = sourceAt(b)
    if (!(u <= to && to <= v) || (rate !== 0 && from === to) || (previous !== undefined && previous !== from))
      refuse('uncovered source, discontinuity or unrepresentable interval')
    previous = to
    end = b
    return { from, to, a, b, sourceAt, outputAt }
  })
  if (direction >= 0 && policy) refuse('reverse policy without reverse playback')
  const start = intervals[0]!.a
  function outputsAt(seconds: number) {
    if (!(u <= seconds && seconds < v)) refuse('outside source range')
    const answers: { segment: number; outputFrames?: [number, number]; outputSeconds?: number }[] = []
    intervals.forEach(({ a, b, from, to, outputAt }, segment) => {
      if (from === to) {
        if (seconds === from) answers.push({ segment, outputFrames: [a, b] })
        return
      }
      if (seconds !== from && !(seconds > Math.min(from, to) && seconds < Math.max(from, to))) return
      const outputSeconds = outputAt(seconds)
      if (!(a / fps <= outputSeconds && outputSeconds < b / fps) || (seconds !== from && outputSeconds === a / fps))
        refuse('source event aliases an output boundary')
      answers.push({ segment, outputSeconds })
    })
    return answers
  }
  // 反查列出每个停顿及离开点，分发只记首次到达。
  const journal = events
    .flatMap(({ seconds: sourceSeconds }, index) => {
      const first = outputsAt(sourceSeconds)[0]
      if (!first) return []
      return [
        {
          id: String(index),
          segment: first.segment,
          sourceSeconds,
          outputSeconds: first.outputSeconds ?? first.outputFrames![0] / fps
        }
      ]
    })
    .sort((a, b) => a.outputSeconds - b.outputSeconds)
  for (let i = 1; i < journal.length; i++) {
    const l = journal[i - 1]!,
      r = journal[i]!
    if (l.outputSeconds === r.outputSeconds && l.sourceSeconds !== r.sourceSeconds)
      refuse('source events alias an output instant')
  }
  return {
    journal: direction !== 0 && policy !== 'mute' ? journal : [],
    outputsAt,
    at(frame: number) {
      if (!Number.isFinite(frame)) refuse('invalid output frame')
      if (frame < start || frame >= end!) return null
      const segment = intervals.findIndex(({ a, b }) => a <= frame && frame < b)
      const { sourceAt, from, to, a } = intervals[segment]!
      const sourceSeconds = sourceAt(frame)
      if (
        sourceSeconds < u ||
        sourceSeconds >= v ||
        (from !== to && frame !== a && (sourceSeconds === from || sourceSeconds === to))
      )
        refuse('unrepresentable source sample')
      const step = sampleIndexAt(sourceSeconds, hz)
      return { segment, sourceSeconds, step, offsetSeconds: sourceSeconds - step / hz }
    }
  }
}
