import { validSourceEventPrefix, type SourceEventPrefix } from '@framegantry/det'
import { fail } from '../validate.ts'
import type { VehicleMotionState } from './vehicle-step.ts'
import { readViewTrace, vehicleChaseView, type ViewBasis, type ViewTrace } from './vehicle-view-history.ts'

export interface VehicleWindowCheckpoint {
  source: string
  inputPrefix: string
  // This is the first unbaked output frame; motion is the state after publishing nextFrame - 1.
  nextFrame: number
  sourceStep: number
  motion: VehicleMotionState
  // Bounded replay evidence, not the event payload or a delivery cursor.
  contactPrefix: SourceEventPrefix
  // Optional view receipt is independent of dynamics and tied to its recurrence.
  chase: ReturnType<ReturnType<typeof vehicleChaseView>['checkpoint']>
  // Raw samples read by the view (including its last right-side query).
  // These are not roots to publish or physical checkpoints to replay.
  viewTrace: ViewTrace | null
}

type ReplayCandidate = {
  checkpoint: Omit<VehicleWindowCheckpoint, 'chase' | 'viewTrace'>
  view: ViewBasis | null
}

function sameView(a: ViewBasis | null, b: ViewBasis | null): boolean {
  return (
    a === b ||
    (a !== null &&
      b !== null &&
      Object.is(a.damping, b.damping) &&
      a.position.every((v, i) => Object.is(v, b.position[i])) &&
      a.heading.every((v, i) => Object.is(v, b.heading[i])))
  )
}

/** Select the latest usable prefix. Duplicate deliveries must agree on adopted state,
 * independent of declaration order and of the encoding of a camera prefix. */
export function restoreVehiclePrefix(input: {
  checkpoints: readonly VehicleWindowCheckpoint[]
  from: number
  recoverPrefix: boolean
  source: string
  motionFields: readonly (keyof VehicleMotionState)[]
  stepAt: (frame: number) => number
  inputPrefixAt: (nextFrame: number) => string
  camera: Parameters<typeof vehicleChaseView>[0]
}): ReplayCandidate | undefined {
  const { checkpoints, from, recoverPrefix, source, motionFields, stepAt, inputPrefixAt, camera } = input
  const ordered = checkpoints
    .filter(
      (c) =>
        Number.isSafeInteger(c.nextFrame) &&
        c.nextFrame > 0 &&
        (recoverPrefix ? c.nextFrame <= from : c.nextFrame === from)
    )
    .sort((a, b) => b.nextFrame - a.nextFrame)
  let restart: ReplayCandidate | undefined
  let inaccessibleView = false
  for (const candidate of ordered) {
    if (restart && candidate.nextFrame < restart.checkpoint.nextFrame) break
    if (
      candidate.source !== source ||
      candidate.sourceStep !== stepAt(candidate.nextFrame - 1) ||
      candidate.inputPrefix !== inputPrefixAt(candidate.nextFrame) ||
      !validSourceEventPrefix(candidate.contactPrefix) ||
      !candidate.motion ||
      !motionFields.every((key) => Number.isFinite(candidate.motion[key]))
    )
      continue

    const chase = vehicleChaseView(camera, candidate.chase)
    if (!chase.compatible) {
      const rows = candidate.viewTrace?.from === 0 ? readViewTrace(candidate.viewTrace, candidate.nextFrame) : null
      if (!rows) {
        inaccessibleView = true
        continue
      }
      try {
        chase.append(rows)
      } catch (error) {
        // Finite serialized samples can still overflow the new recurrence.
        // An unusable view must not hide another usable physical prefix.
        if (!(error instanceof Error) || !error.message.startsWith('E_GAME_CAMERA:')) throw error
        inaccessibleView = true
        continue
      }
    }
    // With no filtered recurrence, this basis cannot affect the next sample.
    const view = camera && camera.damping > 0 ? chase.checkpoint() : null
    if (!restart) {
      // Rendering and constraints may run caller callbacks after adoption.
      // They cannot mutate the physical/input/contact snapshot used by replay.
      restart = {
        checkpoint: {
          source: candidate.source,
          inputPrefix: candidate.inputPrefix,
          nextFrame: candidate.nextFrame,
          sourceStep: candidate.sourceStep,
          motion: { ...candidate.motion },
          contactPrefix: { ...candidate.contactPrefix }
        },
        view
      }
      continue
    }
    const previous = restart.checkpoint
    if (
      !motionFields.every((key) => Object.is(previous.motion[key], candidate.motion[key])) ||
      previous.contactPrefix.count !== candidate.contactPrefix.count ||
      previous.contactPrefix.digest !== candidate.contactPrefix.digest ||
      !sameView(restart.view, view)
    )
      fail(
        'E_GAME_WINDOW_CHECKPOINT_CONFLICT',
        '/game/window',
        'conflicting usable checkpoints for source frame ' + candidate.nextFrame
      )
  }
  if (!restart && !recoverPrefix && (from > 0 || checkpoints.length)) {
    if (inaccessibleView)
      fail('E_GAME_VIEW_HISTORY', '/game/window', 'view-prefix samples are unavailable or over budget')
    fail(
      'E_GAME_WINDOW_CHECKPOINT',
      '/game/window',
      'checkpoint does not match the source, input prefix, state and next frame'
    )
  }
  return restart
}
