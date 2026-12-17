import {
  appendSourceEvents,
  EMPTY_SOURCE_EVENTS,
  prepareSourceSteps,
  sourceEventSecond,
  timeOf
} from '@framegantry/det'
import { initialVehicleMotion, solveVehicleMotion } from './vehicle-step.ts'
import { prepareVehicleWorld, type BakeOptions, type VehicleCommittedContact } from '../game-doc.ts'

export interface RaceKeys {
  left: boolean
  right: boolean
  jump: boolean
}
export const neutralRaceKeys: Readonly<RaceKeys> = Object.freeze({ left: false, right: false, jump: false })

/** A live preview owns the same physical step, publishes once, and never
 * lets a draw or a camera frame initiate another step. */
export function createVehicleSession(options: BakeOptions) {
  const { spec, clock } = options
  const { fps, validFrames: frames } = clock
  const world = prepareVehicleWorld(options, timeOf(1, fps))
  const initial = initialVehicleMotion(spec.vehicle)
  const events: VehicleCommittedContact[] = []
  let prefix = EMPTY_SOURCE_EVENTS
  let tickExpected = 0
  let activeKeys = neutralRaceKeys
  let rotation = world.currentRotation(initial)
  const source = prepareSourceSteps({
    state: initial,
    startTick: 0,
    dt: timeOf(1, fps),
    propose(state) {
      return solveVehicleMotion(
        state,
        {
          throttle: activeKeys.jump ? 1 : 0,
          brake: 0,
          nitro: 0,
          steer: Number(activeKeys.right) - Number(activeKeys.left)
        },
        world.model
      )
    },
    record(proposal, step) {
      const final = world.currentRotation(proposal.end)
      if (!final.every(Number.isFinite)) throw Error('E_GAME_STEP_STATE: invalid live orientation')
      const committed = proposal.horizontalContacts.map((contact, order) => {
        const seconds = sourceEventSecond(step, contact.seconds, fps)
        if (seconds === undefined) throw Error('E_GAME_STEP_STATE: invalid live contact boundary')
        return { step, order, seconds, contact }
      })
      const next = appendSourceEvents(prefix, step, proposal.horizontalContacts)
      if (!next) throw Error('E_GAME_STEP_STATE: live event journal exceeded its limit')
      proposal.adoptConstraints()
      rotation = final
      for (const event of committed) events.push(event)
      prefix = next
    }
  })
  return {
    adopt(tick: number, keys: RaceKeys) {
      if (
        tick !== tickExpected ||
        tick >= frames ||
        !keys ||
        ![keys.left, keys.right, keys.jump].every((value) => typeof value === 'boolean')
      )
        throw Error('E_GAME_SESSION_INPUT: unexpected or invalid source tick')
      // Changes adopted at tick t are used by [t,t+1). The publication at
      // exactly t is still the last completed source state.
      source.advanceTo(tick)
      activeKeys = { ...keys }
      tickExpected++
    },
    read(frame: number) {
      if (frame !== Math.max(0, tickExpected - 1))
        throw Error('E_GAME_SESSION_SAMPLE: no committed state at this source frame')
      return { motion: { ...source.committed() }, rotation: [...rotation] as typeof rotation }
    },
    receipt() {
      return {
        sourceTicks: Math.max(0, tickExpected - 1),
        evaluations: source.evaluations,
        eventCount: prefix.count,
        eventDigest: prefix.digest,
        contacts: structuredClone(events)
      }
    }
  }
}
