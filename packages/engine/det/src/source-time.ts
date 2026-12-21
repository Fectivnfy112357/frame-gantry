import { EaseError } from './ease.ts'

interface SourceInterval {
  duration: number
  from: number
  to: number
}

type SourceTimeInput = {
  fps?: number
  instanceStartSeconds: number
  segments: readonly SourceInterval[]
  events?: readonly { id: string; seconds: number }[]
} & ({ source: 'pure' } | { source: 'recorded'; recordedRange: readonly [number, number] })

function refuse(detail: string): never {
  throw new EaseError('E_SOURCE_TIME', detail)
}

function seconds(n: number) {
  return Number.isFinite(n) && n >= 0
}

/** 按可表示的秒边界分配样本。乘法舍入不能让紧邻边界的时间跨到下一格。 */
export function sampleIndexAt(seconds: number, rate: number) {
  let index = Math.floor(seconds * rate)
  if (index / rate > seconds) index--
  else if ((index + 1) / rate <= seconds) index++
  if (
    !Number.isSafeInteger(index) ||
    index < 0 ||
    !(rate > 0) ||
    !Number.isFinite(rate) ||
    !(index / rate <= seconds && seconds < (index + 1) / rate)
  )
    refuse('unrepresentable sampling grid')
  return index
}

type Span = Omit<SourceInterval, 'duration'> & { begin: number; end: number; fps?: number }

// 只转换能原样往返的帧边界。邻近边界的子样本和非整帧片段保留秒语义。
function frameAt(time: number, fps: number) {
  const frame = Math.round(time * fps)
  return Number.isSafeInteger(frame) && frame / fps === time ? frame : undefined
}

function addSeconds(begin: number, duration: number, fps?: number) {
  if (fps !== undefined) {
    const first = frameAt(begin, fps)
    const count = frameAt(duration, fps)
    if (first !== undefined && count !== undefined && Number.isSafeInteger(first + count)) return (first + count) / fps
  }
  return begin + duration
}

// 正反投影采用相同的整数帧比例，避免倒放时浮点相减把 PCM、换画和事件拆到不同帧。
function mapTime(time: number, begin: number, end: number, from: number, to: number, fps?: number) {
  if (time === begin || from === to) return from
  if (fps !== undefined) {
    const a = frameAt(begin, fps)
    const b = frameAt(end, fps)
    const c = frameAt(from, fps)
    const d = frameAt(to, fps)
    const t = frameAt(time, fps)
    if (a !== undefined && b !== undefined && c !== undefined && d !== undefined && t !== undefined) {
      const numerator = (b - t) * c + (t - a) * d
      const denominator = (b - a) * fps
      if (Number.isSafeInteger(numerator) && Number.isSafeInteger(denominator)) return numerator / denominator
      if (Number.isSafeInteger(numerator)) return numerator / (b - a) / fps
    }
  }
  return from + (to - from) * ((time - begin) / (end - begin))
}

function outputAt(span: Span, s: number) {
  const { begin, end, from, to, fps } = span
  const projected = mapTime(s, from, to, begin, end, fps)
  // 变速时整数输出帧可以对应分数源帧。只有正向精确回读同一源秒时才恢复帧边界。
  if (fps !== undefined && projected !== begin) {
    const frame = Math.round(projected * fps)
    const time = frame / fps
    if (Number.isSafeInteger(frame) && time >= begin && time <= end && mapTime(time, begin, end, from, to, fps) === s)
      return time
  }
  return projected
}

function drawingAt(span: Span, time: number, source: number, hz: number) {
  const k = sampleIndexAt(source, hz)
  if (span.from === span.to) return k
  // 非零片头相减可能损失低位。检查相邻格点在原始输出时轴上的投影，
  // 不能给所有查询统一加 epsilon，否则会错误吸附恰好位于边界前的样本。
  const reached = (index: number) => {
    const n = index / hz
    if (n < Math.min(span.from, span.to)) return true
    if (n > Math.max(span.from, span.to)) return false
    const boundary = outputAt(span, n)
    return span.from < span.to ? time >= boundary : time <= boundary
  }
  const candidate = !reached(k) ? k - 1 : reached(k + 1) ? k + 1 : k
  if (candidate < 0 || !Number.isSafeInteger(candidate) || !reached(candidate) || reached(candidate + 1))
    refuse('sampling grid aliases an output instant')
  return candidate
}

/** 单源纯映射。事件只在准备期投影到输出时轴，查询不派发、更不推进世界状态。 */
export function prepareSourceTime(input: SourceTimeInput) {
  if (
    !input ||
    !seconds(input.instanceStartSeconds) ||
    !Array.isArray(input.segments) ||
    !input.segments.length ||
    (input.source !== 'pure' && input.source !== 'recorded')
  )
    refuse('expected a seekable source and nonempty intervals')
  const start = input.instanceStartSeconds
  const fps = input.fps
  if (fps !== undefined && (!Number.isFinite(fps) || fps <= 0)) refuse('invalid frame rate')
  const firstRecorded = input.source === 'recorded' ? input.recordedRange?.[0] : undefined
  const ids = new Set<string>()
  const events = input.events ?? []
  if (!Array.isArray(events)) refuse('expected an event array')
  for (const e of events) {
    if (!e || typeof e.id !== 'string' || !e.id.trim() || ids.has(e.id) || !seconds(e.seconds))
      refuse('expected unique event IDs and finite source seconds')
    ids.add(e.id)
  }
  const journal: { id: string; sourceSeconds: number; outputSeconds: number; segment: number }[] = []
  let end = start
  let held: number | undefined
  const spans = Array.from(input.segments, (interval, segment) => {
    if (!interval) refuse('missing interval')
    const { duration, from, to } = interval
    const begin = end
    end = addSeconds(begin, duration, fps)
    if (!seconds(from) || !seconds(to) || !Number.isFinite(end) || !(end > begin)) refuse('invalid interval')
    const span = { begin, end, from, to, fps }
    if (input.source === 'recorded') {
      const range = input.recordedRange
      if (
        !range ||
        !seconds(range[0]) ||
        !seconds(range[1]) ||
        Math.min(from, to) < range[0] ||
        Math.max(from, to) > range[1]
      )
        refuse('outside the recorded source range')
    }
    // 反向区间取 (to,from]。连续停顿及其离开点只记首次到达。
    for (const e of events) {
      const s = e.seconds
      if (s === from && held === from) continue
      if (s !== from && !(s > Math.min(from, to) && s < Math.max(from, to))) continue
      const time = outputAt(span, s)
      if (!(time < end) || (s !== from && time === begin)) refuse('event aliases an interval boundary')
      journal.push({ id: e.id, sourceSeconds: s, outputSeconds: time, segment })
    }
    held = from === to ? from : undefined
    return span
  })
  journal.sort((a, b) => a.outputSeconds - b.outputSeconds)
  return {
    endSeconds: end,
    at(outputSeconds: number, hz?: number) {
      if (!Number.isFinite(outputSeconds) || outputSeconds < start || outputSeconds >= end)
        refuse('outside the half-open output range')
      let lo = 0,
        hi = spans.length - 1
      while (lo < hi) {
        const mid = Math.floor((lo + hi) / 2)
        if (spans[mid]!.end <= outputSeconds) lo = mid + 1
        else hi = mid
      }
      const span = spans[lo]!
      const sourceSeconds = mapTime(outputSeconds, span.begin, span.end, span.from, span.to, fps)
      const drawing = hz === undefined ? null : drawingAt(span, outputSeconds, sourceSeconds, hz)
      const heldSeconds = drawing === null ? sourceSeconds : drawing / hz!
      if (firstRecorded !== undefined && heldSeconds < firstRecorded) refuse('held sample precedes the recording')
      return {
        outputSeconds,
        localSeconds: addSeconds(outputSeconds, -start, fps),
        sourceSeconds,
        drawing,
        heldSeconds
      }
    },
    events(begin: number, until: number) {
      if (!seconds(begin) || !seconds(until) || until < begin) refuse('invalid output event window')
      return journal.filter((e) => e.outputSeconds >= begin && e.outputSeconds < until).map((e) => ({ ...e }))
    }
  }
}
