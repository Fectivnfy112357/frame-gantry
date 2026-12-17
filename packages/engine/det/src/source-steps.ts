type Step<S> = Readonly<{
  end: S
  atStart?(): S
  at?(offset: number): S
}>

/**
 * Private forward preparation owns one adopted state and one unpublished
 * proposal. Queries do not change the committed checkpoint or its journal.
 * The host decides when to publish a completely prepared result/window.
 */
export function prepareSourceSteps<S, P extends Step<S>>(input: {
  startTick: number
  state: S
  dt?: number
  propose(state: Readonly<S>, tick: number): P
  record(proposed: P, tick: number): void
}) {
  if (
    !Number.isSafeInteger(input.startTick) ||
    input.startTick < 0 ||
    (input.dt !== undefined && (!Number.isFinite(input.dt) || input.dt <= 0))
  )
    throw new Error('E_SOURCE_STEP: unrepresentable start')
  let tick = input.startTick
  let state = input.state
  let proposal: P | undefined
  let count = 0
  function prepare() {
    if (!proposal) {
      const next = input.propose(state, tick)
      proposal = next
      count++
    }
    return proposal
  }
  return {
    /** Preparing an earlier state requires a fresh admissible checkpoint. */
    advanceTo(target: number) {
      if (!Number.isSafeInteger(target) || target < tick) throw new Error('E_SOURCE_STEP: invalid target tick')
      while (tick < target) {
        const next = prepare()
        try {
          const stateAtEnd = next.end
          input.record(next, tick)
          state = stateAtEnd
        } catch (error) {
          proposal = undefined
          throw error
        }
        tick++
        proposal = undefined
      }
    },
    committed(): S {
      return state
    },
    prospective(offset: number): S {
      if (input.dt === undefined) throw new Error('E_SOURCE_STEP: discrete source has no continuous window')
      if (!Number.isFinite(offset) || offset < 0 || offset >= input.dt)
        throw new Error('E_SOURCE_STEP: offset outside half-open interval')
      const next = prepare()
      try {
        if (typeof next.atStart !== 'function' || typeof next.at !== 'function')
          throw new Error('E_SOURCE_STEP: proposal has no continuous evaluator')
        return offset === 0 ? next.atStart() : next.at(offset)
      } catch (error) {
        proposal = undefined
        throw error
      }
    },
    get evaluations() {
      return count
    }
  }
}

/** Half-open event ownership with a representable source offset. */
export function sourceEventSecond(step: number, offset: number, fps: number): number | undefined {
  if (
    !Number.isSafeInteger(step) ||
    step < 0 ||
    !Number.isSafeInteger(step + 1) ||
    !Number.isFinite(fps) ||
    fps <= 0 ||
    !Number.isFinite(offset) ||
    offset < 0 ||
    offset >= 1 / fps
  )
    return undefined
  const start = step / fps
  const end = (step + 1) / fps
  const seconds = start + offset
  return Number.isFinite(seconds) &&
    Number.isFinite(end) &&
    end > start &&
    seconds < end &&
    (offset === 0 || seconds !== start)
    ? seconds
    : undefined
}

/** A bounded record of the ordered, already adopted source events. */
export type SourceEventPrefix = Readonly<{ count: number; digest: number }>
export const EMPTY_SOURCE_EVENTS: SourceEventPrefix = Object.freeze({ count: 0, digest: 0x811c9dc5 })

export function validSourceEventPrefix(input: unknown): input is SourceEventPrefix {
  if (!input || typeof input !== 'object') return false
  const { count, digest } = input as SourceEventPrefix
  return (
    Number.isSafeInteger(count) &&
    count >= 0 &&
    Number.isInteger(digest) &&
    digest >= 0 &&
    digest <= 0xffffffff &&
    (count !== 0 || digest === EMPTY_SOURCE_EVENTS.digest)
  )
}

/** Compare replay prefixes; this checksum is not an authenticity credential. */
export function appendSourceEvents(
  prefix: SourceEventPrefix,
  step: number,
  events: readonly unknown[],
  encoder = new TextEncoder()
): SourceEventPrefix | undefined {
  const count = prefix.count + events.length
  if (!Number.isSafeInteger(count)) return undefined
  if (!events.length) return prefix
  const encoded = JSON.stringify([step, events], (_key, value: unknown) =>
    Object.is(value, -0) ? { negativeZero: true } : value
  )
  let digest = prefix.digest
  for (const byte of encoder.encode(encoded + '\n')) digest = Math.imul(digest ^ byte, 0x01000193) >>> 0
  return { count, digest }
}
