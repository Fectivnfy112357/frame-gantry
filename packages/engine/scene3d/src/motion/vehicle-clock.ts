import type { GameInput } from '../game-doc.ts'
import { binary64Units, roundBinary64Ratio } from '../geometry/binary64-units.ts'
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
  const wholeSteps = physics / output
  const remainder = physics % output
  const bound = Number(wholeSteps + (remainder === 0n ? 0n : 1n))
  const possibleSteps = Number((BigInt(frames - 1) * physics + output - 1n) / output)
  if (
    !Number.isSafeInteger(bound) ||
    !Number.isSafeInteger(possibleSteps + 1) ||
    (config && (!Number.isSafeInteger(config.maxStepsPerOutputFrame) || config.maxStepsPerOutputFrame < bound))
  )
    invalid('step count is not representable or exceeds the preparation budget')
  function atFrame(frame: number) {
    if (remainder === 0n) return { step: frame * Number(wholeSteps), offset: 0 }
    const scaled = BigInt(frame) * physics
    const tick = scaled / output
    const part = scaled % output
    if (part === 0n) return { step: Number(tick), offset: 0 }
    // part/output is a fraction of one physical step. Convert directly
    // to seconds; two successive conversions can move a contact sample.
    const offset = roundBinary64Ratio(part << 1074n, output * physics)
    if (!(offset > 0 && offset < 1 / physicsFps)) invalid('interior sampling time aliases a source step boundary')
    return { step: Number(tick), offset }
  }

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
    inputs,
    atFrame,
    sourceSteps: possibleSteps + 1,
    // Published output frame k has seen camera changes through k,
    // but the step starting at its exact source tick is not consumed yet.
    prefixAt(nextFrame: number) {
      const last = atFrame(nextFrame - 1)
      return authored.filter(
        (event) => adopted(event) < (event.action === 'camera' ? nextFrame : last.step + (last.offset > 0 ? 1 : 0))
      )
    }
  }
}
