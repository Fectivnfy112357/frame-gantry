import { PARTICLE_BUDGET } from '@framegantry/game'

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
  const count = Math.ceil(duration * ratePerSecond)
  if (
    ![startSeconds, stopSeconds, ratePerSecond, lifeSeconds].every(Number.isFinite) ||
    duration <= 0 ||
    ratePerSecond <= 0 ||
    lifeSeconds <= 0 ||
    !Number.isSafeInteger(count) ||
    count < 1
  )
    throw new Error('E_ENVIRONMENT_EMISSION: invalid source interval or rate')
  if (!Number.isSafeInteger(maximumAlive) || maximumAlive > PARTICLE_BUDGET)
    throw new Error('E_GAME_PARTICLE_BUDGET: particle count exceeds shared budget')

  // Clear numerical ties using represented emission times, not overlaid time
  // rounding. Both searches are monotonic on the same indexed producer.
  const bornAt = (index: number) => startSeconds + index / ratePerSecond
  if (count > 1 && (bornAt(0) === bornAt(1) || bornAt(count - 2) === bornAt(count - 1)))
    throw new Error('E_ENVIRONMENT_EMISSION: adjacent births lose source-time precision')
  function firstThat(test: (index: number) => boolean, hi: number) {
    let lo = 0
    while (lo < hi) {
      const mid = lo + Math.floor((hi - lo) / 2)
      if (test(mid)) hi = mid
      else lo = mid + 1
    }
    return lo
  }
  return {
    forEachAt(seconds: number, visit: (index: number, age: number) => void) {
      if (!Number.isFinite(seconds)) throw new Error('E_ENVIRONMENT_EMISSION: invalid sample time')
      if (seconds < startSeconds) return
      const end = firstThat((index) => bornAt(index) > seconds || bornAt(index) >= stopSeconds, count)
      const start = firstThat((index) => seconds - bornAt(index) < lifeSeconds, end)
      if (end - start > PARTICLE_BUDGET) throw new Error('E_GAME_PARTICLE_BUDGET: particle count exceeds shared budget')
      for (let index = start; index < end; index++) visit(index, seconds - bornAt(index))
    }
  }
}
