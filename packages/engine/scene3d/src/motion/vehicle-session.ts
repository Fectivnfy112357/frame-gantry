import {
  appendSourceEvents,
  EMPTY_SOURCE_EVENTS,
  prepareSourceSteps,
  sourceEventSecond,
  timeOf
} from '@framegantry/det'
import { vehicleSourceClock } from './vehicle-clock.ts'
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
  const grid = vehicleSourceClock(fps, frames, [], options.sourceClock)
  const dt = timeOf(1, grid.physicsFps)
  const world = prepareVehicleWorld(options, dt)
  const initial = initialVehicleMotion(spec.vehicle)
  const events: VehicleCommittedContact[] = []
  let prefix = EMPTY_SOURCE_EVENTS
  let tickExpected = 0
  let activeKeys: Readonly<RaceKeys> = neutralRaceKeys
  const pendingKeys = new Map<number, Readonly<RaceKeys>>()
  let presented = { motion: initial, rotation: world.currentRotation(initial) }
  const source = prepareSourceSteps({
    state: initial,
    startTick: 0,
    dt,
    propose(state, tick) {
      const controls = pendingKeys.get(tick) ?? activeKeys
      return solveVehicleMotion(
        state,
        {
          throttle: controls.jump ? 1 : 0,
          brake: 0,
          nitro: 0,
          steer: Number(controls.right) - Number(controls.left)
        },
        world.model
      )
    },
    record(proposal, step) {
      const final = world.currentRotation(proposal.end)
      if (!final.every(Number.isFinite)) throw Error('E_GAME_STEP_STATE: invalid live orientation')
      const committed = proposal.horizontalContacts.map((contact, order) => {
        const seconds = sourceEventSecond(step, contact.seconds, grid.physicsFps)
        if (seconds === undefined) throw Error('E_GAME_STEP_STATE: invalid live contact boundary')
        return { step, order, seconds, contact }
      })
      const next = appendSourceEvents(prefix, step, proposal.horizontalContacts)
      if (!next) throw Error('E_GAME_STEP_STATE: live event journal exceeded its limit')
      proposal.adoptConstraints()
      activeKeys = pendingKeys.get(step) ?? activeKeys
      pendingKeys.delete(step)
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
      // Inputs are adopted by the next physical boundary at or after the
      // witnessed input; reporting more pictures cannot re-time that step.
      const { step, offset } = grid.atFrame(tick)
      source.advanceTo(step)
      pendingKeys.set(step + (offset === 0 ? 0 : 1), { ...keys })
      const motion = source.prospective(offset)
      const rotation = world.currentRotation(motion)
      if (!rotation.every(Number.isFinite)) throw Error('E_GAME_STEP_STATE: invalid live orientation')
      presented = { motion, rotation }
      tickExpected++
    },
    read(frame: number) {
      if (frame !== Math.max(0, tickExpected - 1))
        throw Error('E_GAME_SESSION_SAMPLE: no committed state at this source frame')
      return { motion: { ...presented.motion }, rotation: [...presented.rotation] as typeof presented.rotation }
    },
    receipt() {
      return {
        sourceTicks: grid.atFrame(Math.max(0, tickExpected - 1)).step,
        evaluations: source.evaluations,
        eventCount: prefix.count,
        eventDigest: prefix.digest,
        contacts: structuredClone(events)
      }
    }
  }
}
