export type FocusHistoryMode = 'normal' | 'strict' | 'prewarm'

type Sample = Readonly<{ seconds: number; subsample: number }>
type StreamIdentity = Readonly<{
  recordVersion: string
  segmentId: string
  instancePath: string
  shotId: string
  viewVersion: string
  timelineDigest: string
  samplingDigest: string
}>
type TemporalWindow = Readonly<{
  source: Sample
  cutAtSourceSeconds: number
  segmentFirst: boolean
  /** Host-supplied, in playback order. It is not guessed from duration, FPS or previous output. */
  required: readonly Sample[]
  requiresHistory: boolean
}>
type HistorySamples = Readonly<{ streamKey: string; samples: readonly Sample[] }>
type TemporalQuery = TemporalWindow &
  Readonly<{
    stream: StreamIdentity
    /** Exclusive source-time end of this shot epoch; supplied by its timeline, not inferred from playback FPS. */
    endAtSourceSeconds: number
    history: HistorySamples | null
  }>

function refuse(why: string): never {
  throw Object.assign(new Error(why), { code: 'E_DOMAIN_TEMPORAL_HISTORY' })
}

function epochKey(streamKey: string, cutAtSourceSeconds: number): string {
  if (!Number.isFinite(cutAtSourceSeconds)) refuse('history needs a finite source cut epoch')
  return JSON.stringify([streamKey, cutAtSourceSeconds])
}

export function temporalStreamKey(i: StreamIdentity, cutAtSourceSeconds: number, endAtSourceSeconds: number): string {
  if (!Number.isFinite(endAtSourceSeconds) || endAtSourceSeconds <= cutAtSourceSeconds)
    refuse('history needs a finite exclusive end after its source cut')
  const parts = [
    i.recordVersion,
    i.segmentId,
    i.instancePath,
    i.shotId,
    i.viewVersion,
    i.timelineDigest,
    i.samplingDigest
  ]
  if (parts.some((part) => typeof part !== 'string' || !part.trim()))
    refuse('history requires versioned identity including shot, segment, assets and sampling')
  return epochKey(JSON.stringify([...parts, endAtSourceSeconds]), cutAtSourceSeconds)
}

function sampleKey(v: Sample) {
  if (!Number.isFinite(v.seconds) || !Number.isSafeInteger(v.subsample) || v.subsample < 0)
    refuse('history sample is missing finite source seconds or a separate subsample identity')
  return JSON.stringify([v.seconds, v.subsample])
}

function decideHistory(
  q: TemporalWindow,
  streamKey: string,
  history: HistorySamples | null,
  endAtSourceSeconds: number
) {
  const sourceKey = sampleKey(q.source)
  if (q.source.seconds < q.cutAtSourceSeconds || q.source.seconds >= endAtSourceSeconds)
    refuse('history needs an explicit cut epoch containing the source sample')
  if (!q.requiresHistory) return { usable: false, warmup: [], reason: 'not-required', streamKey } as const
  const required = new Map<string, Sample>()
  for (const sample of q.required) {
    const key = sampleKey(sample)
    if (
      sample.seconds < q.cutAtSourceSeconds ||
      sample.seconds >= endAtSourceSeconds ||
      sourceKey === key ||
      required.has(key)
    )
      refuse('required sample lies outside the current epoch or would read the output being produced')
    required.set(key, sample)
  }
  if (!required.size) {
    const reason = q.source.seconds === q.cutAtSourceSeconds ? 'cut' : 'no-history'
    return { usable: false, warmup: [], reason, streamKey } as const
  }
  // A delivery boundary never inherits its predecessor's history. A prefix produced
  // for this segment is explicit and may include source samples before the delivery window.
  const available = new Set(
    history?.streamKey === streamKey
      ? history.samples
          .filter((sample) => sample.seconds >= q.cutAtSourceSeconds && sample.seconds < endAtSourceSeconds)
          .map(sampleKey)
      : []
  )
  const missing = [...required].filter(([key]) => !available.has(key)).map(([, sample]) => ({ ...sample }))
  return {
    usable: !missing.length,
    warmup: missing,
    reason: !missing.length ? 'ok' : q.segmentFirst ? 'segment-first' : history ? 'no-history' : 'cold-start',
    streamKey
  } as const
}

export function temporalVerdict(q: TemporalQuery) {
  return decideHistory(
    q,
    temporalStreamKey(q.stream, q.cutAtSourceSeconds, q.endAtSourceSeconds),
    q.history,
    q.endAtSourceSeconds
  )
}

/**
 * A live, mount-owned one-sample stream. Its asset, viewport and delivery
 * identity are the owning mount, not strings standing in for a replay record.
 * No sample token escapes to another mount and no addressable history survives
 * unmount; a new page/segment starts with an empty stream.
 */
export function ownPreviousTemporalSample<T>() {
  type Published = Readonly<{ identity: HistorySamples; value: T }>
  let committed: Published | null = null
  let current: symbol | undefined
  let prefix: Published | null = null
  function clear() {
    current = undefined
    committed = null
    prefix = null
  }
  return {
    clear,
    abort() {
      current = undefined
    },
    clearPrefix() {
      prefix = null
    },
    begin(mode: FocusHistoryMode = 'normal') {
      const previous = mode === 'strict' ? (prefix ?? committed) : committed
      // Reading a predecessor is not adoption. Keep the last accepted sample
      // intact until the new composition submits or actually invalidates it.
      const attempt = Symbol()
      current = attempt
      function requireAttempt() {
        if (current !== attempt) refuse('history publication needs the active output submission')
      }
      function stageEmpty() {
        requireAttempt()
        return () => {
          requireAttempt()
          clear()
        }
      }
      function stage(epoch: string, query: TemporalWindow, value: T) {
        requireAttempt()
        if (!epoch.trim()) refuse('history needs an explicit mount-local shot/cut epoch')
        const streamKey = epochKey(epoch, query.cutAtSourceSeconds)
        // Live observations have only a committed predecessor, never a prewarm
        // request for an unsubmitted sample beyond the current draw.
        if (
          query.required.some(
            (sample) =>
              sample.seconds > query.source.seconds ||
              (sample.seconds === query.source.seconds && sample.subsample >= query.source.subsample)
          )
        )
          refuse('live history can only read a previously submitted sample')
        const verdict = decideHistory(query, streamKey, previous?.identity ?? null, Infinity)
        if (mode === 'strict' && query.required.length && !verdict.usable)
          refuse(
            'required focus history is absent; prewarm source seconds [' +
              verdict.warmup.map(({ seconds }) => seconds).join(',') +
              '] before ' +
              query.source.seconds
          )
        const snapshot = { identity: { streamKey, samples: [{ ...query.source }] }, value }
        return () => {
          requireAttempt()
          current = undefined
          if (mode === 'prewarm') prefix = snapshot
          else committed = snapshot
          return { verdict, previous: mode !== 'prewarm' && verdict.usable ? previous?.value : undefined }
        }
      }
      return { stage, stageEmpty }
    }
  }
}
