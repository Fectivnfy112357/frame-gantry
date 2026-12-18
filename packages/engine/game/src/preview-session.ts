import type { InputKeyframe, InputState } from './input.ts'
import type { PreviewPrefix } from './preview-prefix.ts'

type Action = keyof InputState
type Decision =
  | { sequence: number; activeUs: number; action: Action; pressed: boolean; accepted: true; tick: number }
  | { sequence: number; activeUs: number; action: Action; pressed: boolean; accepted: false; reason: 'paused' | 'end' }

/** Local preview ticks own the adopted-input log; a screen never advances the simulation. */
export function createPreviewSession(
  fps: number,
  frames: number,
  maxPerPulse: number,
  adopt?: (tick: number, input: InputState) => void,
  prefix?: PreviewPrefix
) {
  if (
    !Number.isSafeInteger(fps) ||
    fps < 1 ||
    !Number.isSafeInteger(frames) ||
    frames < 1 ||
    !Number.isSafeInteger(maxPerPulse) ||
    maxPerPulse < 1
  )
    throw new Error('E_PREVIEW_CLOCK')
  const million = 1_000_000n
  let elapsed = 0
  let start: number | undefined
  let last = 0
  let next = 0
  let stopped = false
  let sequence = 0
  let state: InputState = { left: false, right: false, jump: false }
  const receipts: Decision[] = []
  const pending: Extract<Decision, { accepted: true }>[] = []
  const adopted: InputKeyframe[] = []
  let read = 0
  if (prefix) {
    let cursor = 0
    for (let tick = 0; tick < prefix.ticks; tick++) {
      const entry = prefix.script[cursor]
      if (entry?.frame === tick) {
        state = { left: entry.left, right: entry.right, jump: entry.jump }
        adopted.push({ frame: tick, ...state })
        cursor++
      }
      adopt?.(tick, { ...state })
    }
    next = prefix.ticks
    elapsed = next > 0 ? Number((BigInt(next - 1) * million + BigInt(fps) - 1n) / BigInt(fps)) : 0
    if (!Number.isSafeInteger(elapsed)) throw new Error('E_PREVIEW_CLOCK')
  }
  const clock = (now: number) => {
    if (!Number.isSafeInteger(now) || now < last) throw new Error('E_PREVIEW_CLOCK')
    last = now
    const active = elapsed + (start === undefined ? 0 : now - start)
    if (!Number.isSafeInteger(active)) throw new Error('E_PREVIEW_CLOCK')
    return active
  }
  const tickAt = (active: number, ceil = false) => {
    const q = (BigInt(active) * BigInt(fps) + (ceil ? million - 1n : 0n)) / million
    return q >= BigInt(frames) ? frames : Number(q)
  }
  // Source interval [frame - 1, frame] is drawable only after frame commits.
  // Keep one tick of presentation latency, but never replay a stale interval
  // from its start when a callback catches up several committed ticks.
  function phaseAt(now: number, frame: number) {
    if (!Number.isSafeInteger(frame) || frame < 0 || frame >= next) throw new Error('E_PREVIEW_CLOCK')
    const offset = BigInt(clock(now)) * BigInt(fps) - BigInt(frame) * million
    return offset <= 0n ? 0 : offset >= million ? 1 : Number(offset) / Number(million)
  }
  function resume(now: number) {
    clock(now)
    if (!stopped && start === undefined && next < frames) start = now
  }
  function pause(now: number) {
    elapsed = clock(now)
    start = undefined
  }
  function actionTick(now: number) {
    const activeUs = clock(now)
    return { activeUs, tick: Math.max(next, tickAt(activeUs, true)) }
  }
  function input(now: number, action: Action, pressed: boolean) {
    if (stopped) return
    const { activeUs, tick } = actionTick(now)
    const base = { sequence: sequence++, activeUs, action, pressed }
    if (start === undefined || tick >= frames) {
      receipts.push({ ...base, accepted: false, reason: tick >= frames ? 'end' : 'paused' })
      return
    }
    const decision = { ...base, accepted: true as const, tick }
    pending.push(decision)
    receipts.push(decision)
    return { ...decision }
  }
  function pulse(now: number) {
    const active = clock(now)
    const available = Math.min(frames, tickAt(active) + 1)
    if (stopped || start === undefined) return undefined
    const limit = Math.min(available, next + maxPerPulse)
    let frame: number | undefined
    while (next < limit) {
      const tick = next
      const before = read
      let cursor = read
      let proposed = state
      while (cursor < pending.length && pending[cursor]!.tick === tick) {
        const { action, pressed } = pending[cursor++]!
        proposed = { ...proposed, [action]: pressed }
      }
      adopt?.(tick, { ...proposed })
      next++
      read = cursor
      state = proposed
      if (before !== read) adopted.push({ frame: tick, ...state })
      frame = tick
    }
    const applied = pending.slice(0, read).map((decision) => ({ ...decision }))
    if (read) {
      pending.splice(0, read)
      read = 0
    }
    return frame === undefined
      ? undefined
      : { frame, input: { ...state }, debt: available - next, applied, complete: next === frames }
  }
  function stop(now: number) {
    pause(now)
    stopped = true
  }
  return {
    resume,
    pause,
    input,
    actionTick,
    phaseAt,
    pulse,
    stop,
    inputState: () => ({ ...state }),
    receipt: () => ({
      fps,
      frames,
      ticksCommitted: next,
      // An accepted event can still be pending if the preview stopped before its adoption tick.
      decisions: receipts.map((r) => ({ ...r })),
      script: adopted.map((r) => ({ ...r }))
    })
  }
}
