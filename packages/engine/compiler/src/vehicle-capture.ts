import { encodeCheckpointJson } from '@framegantry/authoring/internal'

interface VehicleCaptureInstance {
  p: string
  cid: string
  s: number
  e: number
}

interface VehicleCaptureState {
  owner: { instancePath: string; objectId: string }
  state: { nextFrame: number }
}

type CaptureReceipt = { checkpoint: VehicleCaptureState; steps: number }

/** Host-private job data. Never read from a component slot or an assembly document. */
export function prepareVehicleCapture(raw: string, duration: number, instances: readonly VehicleCaptureInstance[]) {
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
  const { from, to } = request
  const selected = instances.filter(({ cid, s, e }) => cid === 'shot.game-race' && s < to && e > from)
  if (!selected.length) fail('no active vehicle instance')
  const checkpoints = new Map<string, VehicleCaptureState>()
  for (const cp of request.checkpoints) {
    if (!cp?.owner || typeof cp.owner.instancePath !== 'string' || typeof cp.owner.objectId !== 'string' || !cp.state)
      fail('invalid checkpoint envelope')
    const path = cp.owner.instancePath
    if (checkpoints.has(path) || !selected.some(({ p }) => p === path)) fail('unexpected checkpoint owner')
    checkpoints.set(path, cp)
  }
  for (const instance of selected) {
    const start = Math.max(instance.s, from) - instance.s
    const checkpoint = checkpoints.get(instance.p)
    if (
      checkpoint &&
      (!Number.isSafeInteger(checkpoint.state.nextFrame) ||
        checkpoint.state.nextFrame <= 0 ||
        checkpoint.state.nextFrame > start)
    )
      fail('checkpoint extends outside the prefix of ' + instance.p)
  }
  function receipts() {
    if (report.size !== selected.length) fail('not all selected vehicle windows were prepared')
    return selected.map(({ p }) => report.get(p)!)
  }
  return {
    from,
    to,
    forVehicle(instancePath: string, objectId: string) {
      const instance = selected.find(({ p }) => p === instancePath)
      if (!instance) return undefined
      if (used.has(instancePath)) fail('duplicate vehicle preparation')
      used.add(instancePath)
      const checkpoint = checkpoints.get(instancePath)
      if (checkpoint && checkpoint.owner.objectId !== objectId) fail('checkpoint object mismatch')
      const localStart = Math.max(instance.s, from) - instance.s
      const localEnd = Math.min(instance.e, to) - instance.s
      const prefixStart = checkpoint?.state.nextFrame ?? 1
      return {
        from: localStart,
        to: localEnd,
        ...(checkpoint ? { checkpoint } : {}),
        stage(next: VehicleCaptureState, steps: number) {
          if (
            next.owner.instancePath !== instancePath ||
            next.owner.objectId !== objectId ||
            next.state.nextFrame !== localEnd ||
            // A healthy checkpoint consumes only its suffix. A stale or
            // absent checkpoint replays from frame zero, which has no step.
            (steps !== localEnd - 1 && steps !== localEnd - prefixStart) ||
            report.has(instancePath)
          )
            fail('invalid vehicle preparation receipt')
          report.set(instancePath, { checkpoint: next, steps })
        }
      }
    },
    receipts,
    recordChunks(): string[] {
      if (!request.nonce) return []
      // Hyperframes truncates individual console lines. Transport byte chunks,
      // not the state as one formatted line, and keep the signed-zero codec.
      const state = new TextEncoder().encode(
        encodeCheckpointJson({ nonce: request.nonce, from, to, receipts: receipts() })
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
