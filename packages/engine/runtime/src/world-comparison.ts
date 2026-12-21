import { compareFingerprints, digestOf, FINGERPRINT_FIELDS, type RenderFingerprint } from '@framegantry/schema'
import { queryWorld } from './world-query.ts'
import { loadRun, type CaptureRun } from './world-run.ts'

type Reference = { outDir: string; runId: string; fingerprint?: RenderFingerprint }
type Evidence = ReturnType<typeof queryWorld>

function verifyFingerprint(fp: RenderFingerprint, run: CaptureRun) {
  const expected = {
    planDigest: run.identity.plan,
    themeDigest: run.identity.theme,
    moduleDigest: run.identity.modules,
    registryDigest: run.identity.registry,
    assetDigest: run.identity.assets,
    workers: run.environment.workers,
    fps: run.fps,
    seed: run.seed,
    durationFrames: run.durationFrames,
    chromeVersion: run.environment.chromeVersion,
    chromeFlagsBackend: run.environment.chromeFlagsBackend,
    rasterBackend: run.environment.rasterBackend,
    hostFramesVersion: run.environment.hostFramesVersion,
    captureModeActual: run.environment.captureModeActual
  }
  return FINGERPRINT_FIELDS.filter((f) => {
    const observed = fp[f]
    if (observed === undefined) return !['entry', 'skippedByBlock'].includes(f)
    return (
      (typeof observed === 'string' && (!observed.trim() || observed === 'unknown')) ||
      (Object.hasOwn(expected, f) && digestOf(observed) !== digestOf(expected[f as keyof typeof expected]))
    )
  })
}

function measures(e: Evidence) {
  const time = e.samples.map((s) => [
    s.frame,
    s.seconds,
    s.absoluteSample,
    s.states.map(({ object, playbackId, clip, segment, sourceSeconds, step, offsetSeconds }) => [
      object,
      playbackId,
      clip,
      segment,
      sourceSeconds,
      step,
      offsetSeconds
    ])
  ])
  const state = e.samples.map((s) => [
    s.frame,
    s.states,
    s.reads.map(({ instancePath, key, indices }) => [instancePath, key, indices])
  ])
  const events = [
    e.events,
    e.cues.map(({ src, ...cue }) => {
      void src
      return cue
    })
  ]
  const numeric = e.samples.map((s) => [
    s.frame,
    s.states.map(({ object, playbackId, position, velocity, particles, surfaces }) => [
      object,
      playbackId,
      position,
      velocity,
      particles,
      surfaces
    ])
  ])
  const pixels = e.samples.map((s) => [s.frame, s.evidence.image.sha256])
  return { time, state, events, numeric, pixels }
}

/** 先保留原比较口径，再按实收记录限定同条件保证。缺指纹仍可执行逐项诊断。 */
export function compareWorldRuns(a: Reference, b: Reference, options?: { requestC2?: boolean }) {
  const base =
    a.fingerprint && b.fingerprint
      ? compareFingerprints(a.fingerprint, b.fingerprint, options)
      : { mode: 'C3' as const, reasons: ['fingerprint-missing'] }
  const left = loadRun(a.outDir, a.runId),
    right = loadRun(b.outDir, b.runId)
  if (!left.manifest && !right.manifest) return { ...base, base, comparisons: null }
  const reasons = [...base.reasons]
  const issues = [
    ...(a.fingerprint ? verifyFingerprint(a.fingerprint, left) : []),
    ...(b.fingerprint ? verifyFingerprint(b.fingerprint, right) : [])
  ]
  if (issues.length) reasons.push('fingerprint-mismatch:' + Array.from(new Set(issues)).join(','))
  for (const field of Object.keys(left.identity) as (keyof CaptureRun['identity'])[]) {
    if (left.identity[field] !== right.identity[field]) reasons.push('capture.' + field)
  }
  const selectionOf = ({ selection }: CaptureRun) =>
    selection
      ? digestOf({
          kind: selection.kind,
          film: selection.film?.sha256,
          plans: selection.kind === 'exposure' ? selection.plans : undefined,
          layers: selection.kind === 'layers' ? selection.inputs.map(({ id, cube }) => [id, cube]) : undefined
        })
      : null
  if (selectionOf(left) !== selectionOf(right)) reasons.push('capture.selection')
  if (
    a.runId === b.runId ||
    left.archives.some((l) => right.archives.some((r) => r.binding.launch === l.binding.launch))
  )
    reasons.push('shared-observation')
  const mode = base.mode === 'C2' ? 'C2' : reasons.length ? 'C3' : 'C1'
  if (!left.manifest || !right.manifest) return { base, mode, reasons, comparisons: null }
  const reference = queryWorld(a.outDir, { runId: a.runId })
  const candidate = queryWorld(b.outDir, { runId: b.runId })
  const x = measures(reference),
    y = measures(candidate)
  function compare(dimension: keyof typeof x) {
    const ref = x[dimension],
      actual = y[dimension]
    let firstDifference: number | null = null
    for (let i = 0; i < Math.max(ref.length, actual.length); i++) {
      if (i >= ref.length || i >= actual.length || digestOf(ref[i]) !== digestOf(actual[i])) {
        firstDifference = i
        break
      }
    }
    const observed =
      dimension === 'pixels' ||
      dimension === 'events' ||
      (reference.samples.some((s) => s.states.length) && candidate.samples.some((s) => s.states.length))
    return {
      method: dimension === 'pixels' ? 'raw PNG SHA-256' : 'exact recorded values',
      equal: observed ? firstDifference === null : null,
      firstDifference,
      frame:
        firstDifference === null || dimension === 'events'
          ? null
          : (reference.samples[firstDifference]?.frame ?? candidate.samples[firstDifference]?.frame),
      reference: reference.coverage,
      candidate: candidate.coverage
    }
  }
  return {
    base,
    mode,
    reasons,
    comparisons: {
      time: compare('time'),
      state: compare('state'),
      events: compare('events'),
      numeric: compare('numeric'),
      pixels: compare('pixels')
    },
    requested: left.manifest.world.sources.map((s) => ({ object: s.object, requireReplay: s.requireReplay })),
    scope: 'recorded samples, source events, scheduled sounds and raw PNGs only'
  }
}
