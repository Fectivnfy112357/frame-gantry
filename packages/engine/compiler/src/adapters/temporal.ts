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
type TemporalQuery = Readonly<{
  stream: StreamIdentity
  source: Sample
  cutAtSourceSeconds: number
  segmentFirst: boolean
  /** Host-supplied, in playback order. It is not guessed from duration, FPS or previous output. */
  required: readonly Sample[]
  requiresHistory: boolean
  history: Readonly<{ streamKey: string; samples: readonly Sample[] }> | null
}>

function refuse(why: string): never {
  throw Object.assign(new Error(why), { code: 'E_DOMAIN_TEMPORAL_HISTORY' })
}

export function temporalStreamKey(i: StreamIdentity): string {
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
  return JSON.stringify(parts)
}

function sampleKey(v: Sample) {
  if (!Number.isFinite(v.seconds) || !Number.isSafeInteger(v.subsample) || v.subsample < 0)
    refuse('history sample is missing finite source seconds or a separate subsample identity')
  return JSON.stringify([v.seconds, v.subsample])
}

export function temporalVerdict(q: TemporalQuery) {
  const streamKey = temporalStreamKey(q.stream)
  const sourceKey = sampleKey(q.source)
  if (!Number.isFinite(q.cutAtSourceSeconds) || q.source.seconds < q.cutAtSourceSeconds)
    refuse('history needs an explicit cut epoch containing the source sample')
  if (!q.requiresHistory) return { usable: false, warmup: [], reason: 'not-required', streamKey } as const
  const required = new Map<string, Sample>()
  for (const sample of q.required) {
    const key = sampleKey(sample)
    if (sample.seconds < q.cutAtSourceSeconds || sourceKey === key || required.has(key))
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
    q.history?.streamKey === streamKey
      ? q.history.samples.filter((sample) => sample.seconds >= q.cutAtSourceSeconds).map(sampleKey)
      : []
  )
  const missing = [...required].filter(([key]) => !available.has(key)).map(([, sample]) => ({ ...sample }))
  return {
    usable: !missing.length,
    warmup: missing,
    reason: !missing.length ? 'ok' : q.segmentFirst ? 'segment-first' : q.history ? 'no-history' : 'cold-start',
    streamKey
  } as const
}
