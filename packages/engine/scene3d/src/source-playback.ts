import { localSecondsOf, type DomainClock } from '@framegantry/det'

type Clip = Readonly<{
  outputStart: number
  outputEnd: number
  anchorOutput: number
  anchorSource: number
  rate: number
}>

// Internal execution context, deliberately not part of a component or clock declaration.
const bindings = new WeakMap<object, ReturnType<typeof createSourcePlayback>>()

export function bindSourcePlayback(host: object, playback: ReturnType<typeof createSourcePlayback>): void {
  if (bindings.has(host)) throw new Error('E_SOURCE_PLAYBACK: host already bound')
  bindings.set(host, playback)
}

export function sourcePlaybackFor(host: object) {
  return bindings.get(host)
}

export function createSourcePlayback(input: Clip) {
  const { outputStart, outputEnd, anchorOutput, anchorSource, rate } = input
  if (
    ![outputStart, outputEnd, anchorOutput, anchorSource, rate].every(Number.isFinite) ||
    outputStart < 0 ||
    outputEnd <= outputStart ||
    anchorOutput < outputStart ||
    anchorOutput > outputEnd ||
    anchorSource < 0
  )
    throw new Error('E_SOURCE_PLAYBACK: invalid clip')
  const sourceAt = (t: number) => anchorSource + (t - anchorOutput) * rate
  const sourceStart = sourceAt(outputStart)
  const sourceEnd = sourceAt(outputEnd)
  if (![sourceStart, sourceEnd].every((s) => Number.isFinite(s) && s >= 0) || (rate !== 0 && sourceStart === sourceEnd))
    throw new Error('E_SOURCE_PLAYBACK: source bounds not representable')

  function sample(clock: DomainClock) {
    const t = clock.projectSeconds
    const u = localSecondsOf(clock)
    if (t < outputStart || t >= outputEnd) throw new Error('E_SOURCE_PLAYBACK: sample outside clip')
    const s = sourceAt(t)
    if (!Number.isFinite(s) || (rate > 0 && s >= sourceEnd) || (rate < 0 && s <= sourceEnd))
      throw new Error('E_SOURCE_PLAYBACK: sample aliases clip end')
    return { t, u, s }
  }

  function eventOccurrences<E extends { seconds: number }>(events: readonly E[], from: number, to: number) {
    if (!Number.isFinite(from) || !Number.isFinite(to) || from > to)
      throw new Error('E_SOURCE_PLAYBACK: invalid event window')
    if (rate === 0 || from === to) return []
    const result: Array<{ event: E; t: number }> = []
    for (const event of events) {
      const s = event.seconds
      if (!Number.isFinite(s)) throw new Error('E_SOURCE_PLAYBACK: invalid source event time')
      if (rate > 0 ? s < sourceStart || s >= sourceEnd : s > sourceStart || s <= sourceEnd) continue
      const t = s === sourceStart ? outputStart : anchorOutput + (s - anchorSource) / rate
      if (!Number.isFinite(t) || t >= outputEnd || (t === outputStart && s !== sourceStart))
        throw new Error('E_SOURCE_PLAYBACK: event preimage is not representable')
      if (t >= from && t < to) result.push({ event, t })
    }
    return result.sort((a, b) => a.t - b.t)
  }

  return { sample, eventOccurrences }
}
