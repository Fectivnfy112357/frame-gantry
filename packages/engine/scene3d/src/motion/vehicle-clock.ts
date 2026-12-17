import type { GameInput } from '../game-doc.ts'
import { binary64Units } from '../geometry/binary64-units.ts'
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
  const physics = binary64Units(physicsFps)
  const author = binary64Units(authoredFps)
  const output = binary64Units(outputFps)
  // This reader only has authoritative state at completed source ticks.
  // Do not substitute a held or interpolated pose for an off-grid request.
  if (frames > 1 && physics % output !== 0n) invalid('output frames do not land on completed source steps')
  const stepsPerFrame = frames > 1 ? Number(physics / output) : 1
  if (
    !Number.isSafeInteger(stepsPerFrame) ||
    !Number.isSafeInteger((frames - 1) * stepsPerFrame) ||
    (config && (!Number.isSafeInteger(config.maxStepsPerOutputFrame) || config.maxStepsPerOutputFrame < stepsPerFrame))
  )
    invalid('step count is not representable or exceeds the preparation budget')

  function adopted(input: GameInput): number {
    if (!config) return input.frame
    if (!Number.isSafeInteger(input.frame) || input.frame < 0) invalid('invalid authored input frame')
    const target = input.action === 'camera' ? output : physics
    const step = (BigInt(input.frame) * target + author - 1n) / author
    if (step > BigInt(Number.MAX_SAFE_INTEGER)) invalid('adopted frame or step is not representable')
    return Number(step)
  }

  const inputs = config
    ? [...authored].sort((a, b) => a.frame - b.frame).map((event) => ({ ...event, frame: adopted(event) }))
    : authored

  return {
    physicsFps,
    stepsPerFrame,
    inputs,
    sourceStepAtFrame: (frame: number) => frame * stepsPerFrame,
    sourceSteps: (frames - 1) * stepsPerFrame + 1,
    // Published output frame k has seen camera changes through k,
    // but the step starting at its exact source tick is not consumed yet.
    prefixAt(nextFrame: number) {
      const lastFrame = nextFrame - 1
      return authored.filter(
        (event) => adopted(event) < (event.action === 'camera' ? nextFrame : lastFrame * stepsPerFrame)
      )
    }
  }
}
