/** Exact boundaries for the media stage, independent of the presentation sampler. */
export type Rational = Readonly<{ numerator: bigint; denominator: bigint }>

function gcd(a: bigint, b: bigint): bigint {
  while (b) [a, b] = [b, a % b]
  return a
}

export function positiveFraction(value: unknown): Rational | null {
  if (typeof value !== 'string' || !/^\d+\/\d+$/.test(value)) return null
  const [n, d] = value.split('/') as [string, string]
  const numerator = BigInt(n)
  const denominator = BigInt(d)
  return numerator > 0n && denominator > 0n ? { numerator, denominator } : null
}

// FFmpeg's AVRational is signed 32-bit. Do not ask it to silently choose a
// different nearby time base when we cannot represent the requested clock.
const MAX_RATE_PART = 2_147_483_647n

export function mediaRate(fps: number): Rational {
  if (!Number.isFinite(fps) || fps <= 0) throw new Error('E_MEDIA_TIMEBASE: invalid frame rate')
  const broadcastNumerator = Math.round(fps * 1001)
  const represented =
    !Number.isInteger(fps) &&
    broadcastNumerator > 0 &&
    broadcastNumerator % 1000 === 0 &&
    broadcastNumerator / 1001 === fps
      ? { numerator: BigInt(broadcastNumerator), denominator: 1001n }
      : (() => {
          const match = /^(\d+)(?:\.(\d+))?(?:e([+-]?\d+))?$/.exec(String(fps))
          if (!match) throw new Error('E_MEDIA_TIMEBASE: malformed frame rate')
          const fraction = match[2] ?? ''
          const exponent = Number(match[3] ?? 0) - fraction.length
          const digits = BigInt(match[1]! + fraction)
          return exponent >= 0
            ? { numerator: digits * 10n ** BigInt(exponent), denominator: 1n }
            : { numerator: digits, denominator: 10n ** BigInt(-exponent) }
        })()
  const d = gcd(represented.numerator, represented.denominator)
  const numerator = represented.numerator / d
  const denominator = represented.denominator / d
  if (numerator > MAX_RATE_PART || denominator > MAX_RATE_PART)
    throw new Error('E_MEDIA_TIMEBASE: exact frame rate cannot be represented by the encoder')
  return { numerator, denominator }
}

export function frameRateArg(fps: number): string {
  const { numerator, denominator } = mediaRate(fps)
  return denominator === 1n ? String(numerator) : numerator + '/' + denominator
}

/** AV_ROUND_NEAR_INF for nonnegative media container durations. */
export function nearestPositive(numerator: bigint, denominator: bigint): bigint {
  const whole = numerator / denominator
  return whole + ((numerator % denominator) * 2n >= denominator ? 1n : 0n)
}

export function frameBoundary(
  frame: number,
  rate: Rational,
  ticksPerSecond: number,
  rounding: 'floor' | 'nearest' = 'nearest'
): number {
  if (!Number.isSafeInteger(frame) || frame < 0 || !Number.isSafeInteger(ticksPerSecond) || ticksPerSecond <= 0)
    throw new Error('E_MEDIA_TIMEBASE: invalid frame or track clock')
  const ticks = BigInt(frame) * BigInt(ticksPerSecond) * rate.denominator
  const result = rounding === 'floor' ? ticks / rate.numerator : nearestPositive(ticks, rate.numerator)
  if (result > BigInt(Number.MAX_SAFE_INTEGER)) throw new Error('E_MEDIA_TIMEBASE: unsafe track boundary')
  return Number(result)
}

/** First frame boundary at or after an exact media tick, using the same
 * nearest-on-the-project-line rule as forward frameBoundary. */
export function frameAtOrAfterBoundary(tick: number, rate: Rational, ticksPerSecond: number): number {
  if (!Number.isSafeInteger(tick) || tick < 0 || !Number.isSafeInteger(ticksPerSecond) || ticksPerSecond <= 0)
    throw new Error('E_MEDIA_TIMEBASE: invalid track position')
  if (tick === 0) return 0
  const target = (2n * BigInt(tick) - 1n) * rate.numerator
  const scale = 2n * BigInt(ticksPerSecond) * rate.denominator
  const frame = (target + scale - 1n) / scale
  if (frame > BigInt(Number.MAX_SAFE_INTEGER)) throw new Error('E_MEDIA_TIMEBASE: unsafe frame boundary')
  return Number(frame)
}

/** One movie edit-list clock represents an AAC sample and a video frame exactly. */
export function movieTimescale(fps: number, sampleRate: number): string {
  const { numerator } = mediaRate(fps)
  const samples = BigInt(sampleRate)
  const clock = (numerator / gcd(numerator, samples)) * samples
  if (clock > MAX_RATE_PART) throw new Error('E_MEDIA_TIMEBASE: no exact common movie clock')
  return String(clock)
}
