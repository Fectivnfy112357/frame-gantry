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
