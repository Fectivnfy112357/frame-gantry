import type { GameInput } from '../game-doc.ts'
import { relateTimeGrids } from '@framegantry/det'
import { fail } from '../validate.ts'

/** Private bake configuration, not an Assembly/SceneDoc field. */
export interface VehicleSourceClock {
  authoredFps: number
  physicsFps: number
  maxStepsPerOutputFrame: number
}

function invalid(reason: string): never {
  return fail('E_GAME_SOURCE_CLOCK', '/game/clock', reason)
}

export function vehicleSourceClock(
  outputFps: number,
  frames: number,
  authored: readonly GameInput[],
  config?: Readonly<VehicleSourceClock>
) {
  const physicsFps = config?.physicsFps ?? outputFps
  const authoredFps = config?.authoredFps ?? outputFps
  if (![outputFps, physicsFps, authoredFps].every((fps) => Number.isFinite(fps) && fps > 0))
    invalid('rates must be positive and finite')
  const sampling = relateTimeGrids(outputFps, physicsFps)
  const authorToPhysics = relateTimeGrids(authoredFps, physicsFps)
  const authorToOutput = relateTimeGrids(authoredFps, outputFps)
  const bound = sampling.ceil(1)
  const possibleSteps = sampling.floor(frames - 1)
  if (
    !Number.isSafeInteger(possibleSteps + 1) ||
    (config && (!Number.isSafeInteger(config.maxStepsPerOutputFrame) || config.maxStepsPerOutputFrame < bound))
  )
    invalid('step count is not representable or exceeds the preparation budget')

  function adopted(input: GameInput): number {
    if (!config) return input.frame
    if (!Number.isSafeInteger(input.frame) || input.frame < 0) invalid('invalid authored input frame')
    return (input.action === 'camera' ? authorToOutput : authorToPhysics).ceil(input.frame)
  }

  const inputs = config
    ? [...authored].sort((a, b) => a.frame - b.frame).map((event) => ({ ...event, frame: adopted(event) }))
    : authored

  return {
    physicsFps,
    inputs,
    atFrame: sampling.locate,
    sourceSteps: possibleSteps + 1,
    // Checkpoint motion remains at the last committed tick. The recorded
    // frame (and camera history), however, may read its right-side contact.
    prefixAt(nextFrame: number) {
      const last = sampling.locate(nextFrame - 1)
      return authored.filter(
        (event) => adopted(event) < (event.action === 'camera' ? nextFrame : last.step + (config ? 1 : 0))
      )
    }
  }
}
