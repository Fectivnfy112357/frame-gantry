import { PARTICLE_BUDGET } from '@framegantry/game'

/** Particle and impact ownership is source-time and half-open. */
export const ageWithinLifetime = (age: number, lifetime: number) => age >= 0 && age < lifetime

/** Index range for a continuous emitter. Source indices are stable across seek and repeated views. */
export function createParticleWindow(input: {
  startSeconds: number
  stopSeconds: number
  ratePerSecond: number
  lifeSeconds: number
}) {
  const { startSeconds, stopSeconds, ratePerSecond, lifeSeconds } = input
  const maximumAlive = Math.ceil(lifeSeconds * ratePerSecond)
  const duration = stopSeconds - startSeconds
  const period = 1 / ratePerSecond
  if (
    ![startSeconds, stopSeconds, ratePerSecond, lifeSeconds].every(Number.isFinite) ||
    duration <= 0 ||
    ratePerSecond <= 0 ||
    lifeSeconds <= 0 ||
    !Number.isFinite(period) ||
    !Number.isFinite(duration)
  )
    throw new Error('E_ENVIRONMENT_EMISSION: invalid source interval or rate')
  if (!Number.isSafeInteger(maximumAlive) || maximumAlive > PARTICLE_BUDGET)
    throw new Error('E_GAME_PARTICLE_BUDGET: particle count exceeds shared budget')

  // Clear numerical ties using represented emission times, not overlaid time
  // rounding. Both searches are monotonic on the same indexed producer.
  const bornAt = (index: number) => startSeconds + index / ratePerSecond
  function firstThat(test: (index: number) => boolean, hi: number) {
    let lo = 0
    while (lo < hi) {
      const mid = lo + Math.floor((hi - lo) / 2)
      if (test(mid)) hi = mid
      else lo = mid + 1
    }
    return lo
  }
  const maxIndex = Number.MAX_SAFE_INTEGER
  if (bornAt(maxIndex) < stopSeconds)
    throw new Error('E_ENVIRONMENT_EMISSION: emission index exceeds numeric precision')
  const count = firstThat((index) => bornAt(index) >= stopSeconds, maxIndex)
  // Each represented birth must be separable from its neighbors over the
  // prepared interval, not just at one endpoint.
  if (count > 1 && period <= Number.EPSILON * Math.max(Math.abs(startSeconds), Math.abs(stopSeconds), duration))
    throw new Error('E_ENVIRONMENT_EMISSION: adjacent births lose source-time precision')
  // Represented birth times can put an extra index inside the half-open age
  // window. The total births and the enforced shared budget are hard bounds.
  const capacity = Math.min(count, PARTICLE_BUDGET)
  return {
    capacity,
    forEachAt(seconds: number, visit: (index: number, age: number, bornSeconds: number) => void) {
      if (!Number.isFinite(seconds)) throw new Error('E_ENVIRONMENT_EMISSION: invalid sample time')
      if (seconds < startSeconds) return
      const end = firstThat((index) => bornAt(index) > seconds || bornAt(index) >= stopSeconds, count)
      const start = firstThat((index) => ageWithinLifetime(seconds - bornAt(index), lifeSeconds), end)
      if (end - start > capacity) throw new Error('E_GAME_PARTICLE_BUDGET: particle count exceeds shared budget')
      for (let index = start; index < end; index++) {
        const birth = bornAt(index)
        visit(index, seconds - birth, birth)
      }
    }
  }
}
