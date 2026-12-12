import { rngStream } from '../../../packages/engine/det/src/rng.ts'

export function sampleFrames(plan, randomCount = 2) {
  const frames = new Set([0, plan.durationFrames - 1])
  for (const cut of plan.cuts) {
    frames.add(cut.frame)
    if (cut.endFrame !== undefined) frames.add(cut.endFrame)
  }
  const pool = Array.from({ length: plan.durationFrames }, (_, i) => i).filter((i) => !frames.has(i))
  const rng = rngStream(plan.seed, 'seek')
  for (let i = 0; i < randomCount && pool.length; i++) frames.add(pool.splice(rng.int(0, pool.length - 1), 1)[0])
  return [...frames].sort((a, b) => a - b)
}
export function compareSamples(reference, frames, samples) {
  const seen = new Map(samples.map((s) => [s.frame, s.hash]))
  if (seen.size !== samples.length || seen.size !== frames.length) throw new Error('seek count mismatch')
  for (const frame of frames) {
    if (!seen.has(frame)) throw new Error('missing seek ' + frame)
    if (!reference[frame] || seen.get(frame) !== reference[frame]) throw new Error('seek mismatch ' + frame)
  }
}
