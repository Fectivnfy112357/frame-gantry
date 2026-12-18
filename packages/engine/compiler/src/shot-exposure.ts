import type { AssemblyCameraShot } from '@framegantry/schema'

/** A single linear gain for 3D paint, not a camera pose, shutter or display layer effect. */
export type ShotExposureIntent = Readonly<{
  from: number
  end: number
  gain: number
}>

export function shotExposureIntents(shots: readonly AssemblyCameraShot[]): ShotExposureIntent[] {
  return shots.flatMap(({ from, to, exposureGain }) =>
    exposureGain === undefined ? [] : [{ from, end: to + 1, gain: exposureGain }]
  )
}

/** Assembly author bounds are inclusive integer frames; a subframe belongs to its frame cell. */
export function shotExposureAt(shots: readonly ShotExposureIntent[], frame: number) {
  // The assembly validator guarantees sorted, nonoverlapping shot bounds.
  let lo = 0,
    hi = shots.length
  while (lo < hi) {
    const i = lo + Math.floor((hi - lo) / 2)
    if (shots[i]!.end <= frame) lo = i + 1
    else hi = i
  }
  const shot = shots[lo]
  return shot && frame >= shot.from && frame < shot.end ? shot : undefined
}
