/** Existing water-shader life; this is not a new authoring budget. */
export const WATER_WAVE_LIFE_SECONDS = 4

/**
 * Skip the expired prefix of a source-time-sorted timeline. Compare the age
 * directly so the rendering predicate and search agree at the half-open end
 * even when subtracting the cutoff from the playhead would round differently.
 */
export function firstLiveWaterWave(entries: readonly { seconds: number }[], seconds: number): number {
  let lo = 0
  let hi = entries.length
  while (lo < hi) {
    const mid = Math.floor((lo + hi) / 2)
    if (seconds - entries[mid]!.seconds >= WATER_WAVE_LIFE_SECONDS) lo = mid + 1
    else hi = mid
  }
  return lo
}
