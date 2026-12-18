import { relateTimeGrids, sourceEventSecond, validSourceEventPrefix, type SourceEventPrefix } from '@framegantry/det'
import { encodeCheckpointJson } from '@framegantry/authoring/internal'

interface VehicleCaptureInstance {
  p: string
  cid: string
  s: number
  e: number
}

interface VehicleCaptureState {
  owner: { instancePath: string; objectId: string }
  state: VehiclePrefixIdentity
}

interface VehiclePrefixIdentity {
  nextFrame: number
  sourceStep: number
  source: string
  inputPrefix: string
  contactPrefix: SourceEventPrefix
}

function validIdentity(state: VehiclePrefixIdentity | undefined) {
  return (
    !!state &&
    Number.isSafeInteger(state.nextFrame) &&
    state.nextFrame > 0 &&
    Number.isSafeInteger(state.sourceStep) &&
    state.sourceStep >= 0 &&
    typeof state.source === 'string' &&
    typeof state.inputPrefix === 'string' &&
    validSourceEventPrefix(state.contactPrefix)
  )
}

const identity = ({ nextFrame, sourceStep, source, inputPrefix, contactPrefix }: VehiclePrefixIdentity) =>
  encodeCheckpointJson([nextFrame, sourceStep, source, inputPrefix, contactPrefix.count, contactPrefix.digest])

type CommittedContact = {
  readonly step: number
  readonly order: number
  readonly seconds: number
  readonly contact: { readonly seconds: number }
}
type CaptureReceipt = {
  checkpoint: VehicleCaptureState
  steps: number
  contacts: readonly CommittedContact[]
  adopted: VehiclePrefixIdentity | null
}

/** An invocation-supplied transport for exactly one admitted vehicle. */
export interface VehicleCaptureClock {
  instancePath: string
  authoredFps: number
  physicsFps: number
  maxStepsPerOutputFrame: number
}

export function readVehicleCaptureClock(profile: unknown, outputFps: number | undefined): VehicleCaptureClock {
  const value = profile as VehicleCaptureClock
  if (
    !value ||
    typeof value !== 'object' ||
    Object.keys(value).length !== 4 ||
    !['instancePath', 'authoredFps', 'physicsFps', 'maxStepsPerOutputFrame'].every((key) =>
      Object.hasOwn(value, key)
    ) ||
    typeof value.instancePath !== 'string' ||
    !value.instancePath ||
    ![value.authoredFps, value.physicsFps, outputFps].every(
      (rate) => typeof rate === 'number' && Number.isFinite(rate) && rate > 0
    ) ||
    !Number.isSafeInteger(value.maxStepsPerOutputFrame) ||
    value.maxStepsPerOutputFrame < 1 ||
    relateTimeGrids(outputFps!, value.physicsFps).ceil(1) > value.maxStepsPerOutputFrame
  )
    throw new Error('E_DOMAIN_VEHICLE_CAPTURE: invalid vehicle clock or step budget')
  return Object.freeze({
    instancePath: value.instancePath,
    authoredFps: value.authoredFps,
    physicsFps: value.physicsFps,
    maxStepsPerOutputFrame: value.maxStepsPerOutputFrame
  })
}

/** Host-private job data. Never read from a component slot or an assembly document. */
export function prepareVehicleCapture(
  raw: string,
  duration: number,
  instances: readonly VehicleCaptureInstance[],
  outputFps?: number
) {
  const report = new Map<string, CaptureReceipt>()
  const used = new Set<string>()
  const fail = (reason: string): never => {
    throw new Error('E_DOMAIN_VEHICLE_CAPTURE: ' + reason)
  }
  const request = JSON.parse(raw) as {
    from: number
    to: number
    checkpoints: VehicleCaptureState[]
    nonce?: string
    sourceClock?: VehicleCaptureClock
  }
  if (
    !request ||
    !Number.isSafeInteger(request.from) ||
    !Number.isSafeInteger(request.to) ||
    request.from < 0 ||
    request.to > duration ||
    request.to <= request.from ||
    !Array.isArray(request.checkpoints) ||
    (request.nonce !== undefined && !/^[a-f0-9]{32}$/.test(request.nonce))
  )
    fail('invalid render window')
  const profile =
    request.sourceClock === undefined ? undefined : readVehicleCaptureClock(request.sourceClock, outputFps)
  if (profile && !instances.some(({ cid, p }) => cid === 'shot.game-race' && p === profile.instancePath))
    fail('clock target is not an admitted vehicle')
  const { from, to } = request
  const selected = instances.filter(({ cid, s, e }) => cid === 'shot.game-race' && s < to && e > from)
  const byOwner = new Map(selected.map((instance) => [instance.p, instance]))
  if (!selected.length) fail('no active vehicle instance')
  if (byOwner.size !== selected.length) fail('duplicate vehicle owner')
  const checkpoints = new Map<string, VehicleCaptureState[]>()
  for (const cp of request.checkpoints) {
    if (!cp?.owner || typeof cp.owner.instancePath !== 'string' || typeof cp.owner.objectId !== 'string' || !cp.state)
      fail('invalid checkpoint envelope')
    const path = cp.owner.instancePath
    const instance = byOwner.get(path)
    if (!instance) return fail('unexpected checkpoint owner')
    const predictions = checkpoints.get(path) ?? []
    const start = Math.max(instance.s, from) - instance.s
    const frame = cp.state.nextFrame
    if (!Number.isSafeInteger(frame) || frame <= 0 || frame > start)
      fail('checkpoint extends outside the prefix of ' + path)
    if (!validIdentity(cp.state)) fail('invalid checkpoint envelope')
    if (predictions.length >= 24 || predictions.some((item) => identity(item.state) === identity(cp.state)))
      fail('unexpected checkpoint owner or repeated prefix')
    predictions.push(cp)
    checkpoints.set(path, predictions)
  }
  function receipts() {
    if (report.size !== selected.length) fail('not all selected vehicle windows were prepared')
    return selected.map(({ p }) => report.get(p)!)
  }
  return {
    from,
    to,
    forVehicle(instancePath: string, objectId: string) {
      const instance = byOwner.get(instancePath)
      if (!instance) return undefined
      if (used.has(instancePath)) fail('duplicate vehicle preparation')
      used.add(instancePath)
      const candidates = checkpoints.get(instancePath) ?? []
      if (candidates.some(({ owner }) => owner.objectId !== objectId)) fail('checkpoint object mismatch')
      const localStart = Math.max(instance.s, from) - instance.s
      const localEnd = Math.min(instance.e, to) - instance.s
      const vehicleProfile = profile?.instancePath === instancePath ? profile : undefined
      const grid = vehicleProfile && relateTimeGrids(outputFps!, vehicleProfile.physicsFps)
      const sourceRate = vehicleProfile?.physicsFps ?? outputFps
      const throughFrame = localEnd - 1
      const coldSteps = grid ? grid.floor(throughFrame) + 1 : throughFrame
      const candidateIdentities = new Set(
        candidates
          .filter(({ state }) => state.sourceStep === (grid?.floor(state.nextFrame - 1) ?? state.nextFrame - 1))
          .map(({ state }) => identity(state))
      )
      const firstOwnedFrame = Math.max(0, localStart - 1)
      const firstOwnedStep = grid?.floor(firstOwnedFrame) ?? firstOwnedFrame
      const endStep = grid?.floor(throughFrame) ?? throughFrame
      return {
        from: localStart,
        to: localEnd,
        ...(candidates.length ? { checkpoints: candidates } : {}),
        ...(vehicleProfile ? { sourceClock: vehicleProfile } : {}),
        stage(
          next: VehicleCaptureState,
          steps: number,
          contacts: readonly CommittedContact[],
          adopted: VehiclePrefixIdentity | null
        ) {
          if (
            next.owner.instancePath !== instancePath ||
            next.owner.objectId !== objectId ||
            !validIdentity(next.state) ||
            next.state.nextFrame !== localEnd ||
            next.state.sourceStep !== endStep ||
            (adopted === null
              ? steps !== coldSteps
              : !validIdentity(adopted) ||
                adopted.source !== next.state.source ||
                !candidateIdentities.has(identity(adopted)) ||
                steps !== coldSteps - adopted.sourceStep) ||
            report.has(instancePath)
          )
            fail('invalid vehicle preparation receipt')
          let previousStep = -1
          let previousOrder = -1
          let previousSeconds = -Infinity
          for (const { step, order, seconds, contact } of contacts) {
            if (
              !Number.isSafeInteger(step) ||
              step < firstOwnedStep ||
              step >= endStep ||
              step < previousStep ||
              order !== (step === previousStep ? previousOrder + 1 : 0) ||
              !Number.isFinite(seconds) ||
              seconds < previousSeconds ||
              (sourceRate !== undefined &&
                (!contact || seconds !== sourceEventSecond(step, contact.seconds, sourceRate)))
            )
              fail('invalid committed contact sequence')
            previousStep = step
            previousOrder = order
            previousSeconds = seconds
          }
          report.set(instancePath, { checkpoint: next, steps, contacts, adopted })
        }
      }
    },
    receipts,
    recordChunks(): string[] {
      if (!request.nonce) return []
      // Hyperframes truncates individual console lines. Transport byte chunks,
      // not the state as one formatted line, and keep the signed-zero codec.
      const state = new TextEncoder().encode(
        encodeCheckpointJson({
          nonce: request.nonce,
          from,
          to,
          ...(profile ? { sourceClock: profile } : {}),
          receipts: receipts()
        })
      )
      const chunkBytes = 512
      const count = Math.ceil(state.length / chunkBytes)
      return Array.from({ length: count }, (_, index) =>
        JSON.stringify({
          nonce: request.nonce,
          index,
          count,
          data: btoa(String.fromCharCode(...state.subarray(index * chunkBytes, (index + 1) * chunkBytes)))
        })
      )
    }
  }
}
