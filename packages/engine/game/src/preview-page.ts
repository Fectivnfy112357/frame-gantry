import { createPreviewSession } from './preview-session.ts'
import type { InputState } from './input.ts'
import { readPreviewPrefix, type PreviewPrefix } from './preview-prefix.ts'
import { createPreviewRules, type PreviewBodies, type PreviewRule } from './preview-rules.ts'
import { createPreviewPicking, type PreviewView } from './preview-picking.ts'

type PreviewMotion = Readonly<{ frame: number; player: Readonly<{ x: number }>; bodies: PreviewBodies }>

export function mount(
  surface: HTMLElement,
  canvas: HTMLCanvasElement,
  fps: number,
  frames: number,
  present: (
    frame: number,
    input: InputState,
    ruleState: Readonly<Record<string, boolean>>,
    reverse: boolean,
    movement: PreviewMotion | undefined
  ) => PreviewView | undefined,
  dispose: () => void | Promise<void>,
  identity: string,
  source?: {
    rules: readonly PreviewRule[]
    targets: readonly string[]
    lapFrames?: number
    bodyIds?: readonly string[]
    objectGeneration?: (object: string, tick: number, input: InputState) => number | undefined
    sampleMotion: (tick: number, input: InputState, acceptedX?: number) => PreviewMotion
  },
  createMotion?: () => {
    adopt(frame: number, input: InputState): void
    present(frame: number): void
    receipt(): unknown
  }
) {
  const lapFrames = source?.lapFrames
  if (lapFrames !== undefined && (!Number.isSafeInteger(lapFrames) || lapFrames < 2))
    throw new Error('E_PREVIEW_RULE: invalid lap length')
  const picking = createPreviewPicking()
  function prepareRun(prefix?: PreviewPrefix) {
    const motion = createMotion?.()
    const rules = source && createPreviewRules(source.rules, source.targets, source.bodyIds)
    let sample: PreviewMotion | undefined
    const session = createPreviewSession(
      fps,
      frames,
      8,
      (tick, input) => {
        let settle: (() => void) | undefined
        let nextSample: PreviewMotion | undefined
        if (rules && source) {
          const frame = lapFrames === undefined ? tick : tick % lapFrames
          nextSample = source.sampleMotion(frame, input)
          if (!nextSample || nextSample.frame !== frame) throw new Error('E_PREVIEW_RULE: missing committed motion')
          const proposal = rules.prepare(
            tick,
            nextSample.player.x,
            input.jump,
            nextSample.bodies,
            lapFrames === undefined ? 0 : Math.floor(tick / lapFrames),
            (acceptedX) => {
              if (nextSample!.player.x !== acceptedX) nextSample = source.sampleMotion(frame, input, acceptedX)
              if (!nextSample || nextSample.frame !== frame || nextSample.player.x !== acceptedX)
                throw new Error('E_PREVIEW_RULE: constrained motion cannot be adopted')
              return nextSample.bodies
            }
          )
          settle = proposal.commit
        }
        // Validate both derived reads before advancing motion. A missing
        // generation or conflicting rule may not leave a half-adopted step.
        const picks =
          !prefix || tick >= prefix.ticks
            ? picking.prepareAdoption(tick, (object) => source?.objectGeneration?.(object, tick, input))
            : undefined
        motion?.adopt(tick, input)
        settle?.()
        picks?.()
        sample = nextSample
      },
      prefix
    )
    return { rules, session, motion, sample: () => sample }
  }
  let { rules, session, motion, sample } = prepareRun()
  let inherited = 0
  let releaseOnResume = false
  let reverse = false
  let visibleFrame = 0
  let intervalShownAt: number | undefined
  let stateBeforeInterval: Readonly<Record<string, boolean>> = {}
  const authoredMotionLocks = source?.rules.some(({ effect }) => effect === 'lock-motion')
  let shownInput: InputState = { left: false, right: false, jump: false }
  const inputTiming = new Map<
    number,
    {
      eventUs: number
      arrivalUs: number
      tick: number
      outcome: 'queued' | 'coalesced' | 'submitted' | 'stopped'
      frame?: number
      submittedUs?: number
      nextAnimationUs?: number
      debt?: number
    }
  >()
  let awaitingFrame: number[] = []
  let lastLatencyUs: number | undefined
  motion?.present(0)
  let view = present(0, shownInput, {}, reverse, sample())
  picking.publish(0, view)
  const receipt = () => ({
    ...session.receipt(),
    inheritedTicks: inherited,
    picks: picking.receipt(),
    inputTiming: [...inputTiming].map(([sequence, timing]) => ({ sequence, ...timing })),
    rules: rules?.receipt() ?? [],
    ruleMotion: rules?.movement(),
    lap: rules?.lap() ?? 0,
    ...(motion ? { motion: motion.receipt() } : {})
  })
  const clock = () => Math.round(performance.now() * 1000)
  const controls = document.createElement('div')
  controls.setAttribute('data-local-preview-controls', '')
  controls.style.cssText =
    'position:fixed;z-index:2147483647;top:0;right:0;max-width:min(42vw,420px);background:#fff;color:#111;padding:8px;overflow-wrap:anywhere'
  const button = (label: string) => {
    const item = document.createElement('button')
    item.textContent = label
    controls.append(item)
    return item
  }
  const play = button('Play')
  const pause = button('Pause')
  const stop = button('Stop')
  const save = button('Save input receipt')
  const savePrefix = button('Save restart point')
  const reverseView = source?.objectGeneration ? button('Reverse view') : undefined
  const restore = document.createElement('input')
  restore.type = 'file'
  restore.accept = '.json,application/json'
  restore.setAttribute('aria-label', 'Restore restart point')
  if (identity) controls.append(restore)
  else savePrefix.hidden = true
  const status = document.createElement('output')
  status.textContent = 'Ready; focus the preview to use arrow keys and Space'
  controls.append(status)
  document.body.append(controls)
  surface.tabIndex = 0
  surface.setAttribute('aria-label', 'Interactive preview')

  const handlers = new AbortController()
  let request = 0
  let running = false
  let ended = false
  const keys = new Map<string, keyof InputState>([
    ['ArrowLeft', 'left'],
    ['ArrowRight', 'right'],
    ['Space', 'jump']
  ])
  const held = new Set<keyof InputState>()
  function key(event: KeyboardEvent) {
    const action = keys.get(event.code)
    if (!action || event.repeat) return
    event.preventDefault()
    const pressed = event.type === 'keydown'
    if (held.has(action) === pressed) return
    const arrivalUs = clock()
    const decision = session.input(arrivalUs, action, pressed)
    const eventUs = Math.round(event.timeStamp * 1000)
    if (event.isTrusted && decision && Number.isSafeInteger(eventUs) && eventUs >= 0 && eventUs <= arrivalUs) {
      inputTiming.set(decision.sequence, { eventUs, arrivalUs, tick: decision.tick, outcome: 'queued' })
    }
    if (!running) return
    if (pressed) held.add(action)
    else held.delete(action)
  }
  function release() {
    for (const action of held) session.input(clock(), action, false)
    held.clear()
  }
  const options = { signal: handlers.signal }
  surface.addEventListener(
    'click',
    (event) => {
      if (event.target !== surface && event.target !== canvas) return
      const rect = canvas.getBoundingClientRect()
      if (!view || !rect.width || !rect.height) {
        picking.publish(visibleFrame, undefined)
        picking.click(0, 0, running)
        return
      }
      const target = running ? Math.max(visibleFrame + 1, session.actionTick(clock()).tick) : undefined
      picking.click(
        ((event.clientX - rect.left) / rect.width) * view.width,
        ((event.clientY - rect.top) / rect.height) * view.height,
        running,
        target !== undefined && target < frames ? target : undefined
      )
    },
    options
  )
  surface.addEventListener('keydown', key, options)
  surface.addEventListener('keyup', key, options)
  surface.addEventListener('blur', release, options)
  // Losing tab or window focus need not blur the focused element or deliver keyup here.
  window.addEventListener('blur', release, options)
  document.addEventListener(
    'visibilitychange',
    () => {
      if (document.hidden) release()
    },
    options
  )
  function halt() {
    running = false
    cancelAnimationFrame(request)
  }
  function finish() {
    if (ended) return
    ended = true
    halt()
    session.stop(clock())
    picking.cancel('stopped')
    for (const timing of inputTiming.values()) if (timing.outcome === 'queued') timing.outcome = 'stopped'
    awaitingFrame = []
    handlers.abort()
    play.disabled = pause.disabled = stop.disabled = true
    if (reverseView) reverseView.disabled = true
    void dispose()
  }
  function pulse() {
    if (!running) return
    try {
      const now = clock()
      // A subsequent animation callback is a browser paint opportunity, not
      // proof that a display panel has scanned out the previous frame.
      for (const sequence of awaitingFrame) inputTiming.get(sequence)!.nextAnimationUs = now
      awaitingFrame = []
      const before = rules?.state() ?? {}
      const state = session.pulse(now)
      if (state) {
        motion?.present(state.frame)
        const adopted = sample()
        intervalShownAt = now
        stateBeforeInterval = before
        view =
          authoredMotionLocks && source && rules && adopted
            ? present(
                state.frame,
                state.input,
                before,
                reverse,
                source.sampleMotion(adopted.frame, state.input, rules.readAt(state.frame, 0))
              )
            : present(state.frame, state.input, rules?.state() ?? {}, reverse, adopted)
        const submittedUs = clock()
        const latest = new Map(state.applied.map((decision) => [decision.action, decision.sequence]))
        for (const decision of state.applied) {
          const observation = inputTiming.get(decision.sequence)
          if (!observation) continue
          observation.frame = state.frame
          observation.debt = state.debt
          if (
            latest.get(decision.action) !== decision.sequence ||
            shownInput[decision.action] === state.input[decision.action]
          ) {
            observation.outcome = 'coalesced'
          } else {
            observation.outcome = 'submitted'
            observation.submittedUs = submittedUs
            lastLatencyUs = submittedUs - observation.eventUs
            awaitingFrame.push(decision.sequence)
          }
        }
        shownInput = state.input
        visibleFrame = state.frame
        picking.publish(visibleFrame, view)
        status.textContent =
          'Frame ' +
          state.frame +
          '; pending ticks ' +
          state.debt +
          (lapFrames === undefined ? '' : '; lap ' + ((rules?.lap() ?? 0) + 1)) +
          (lastLatencyUs === undefined ? '' : '; input to submission ' + (lastLatencyUs / 1000).toFixed(1) + ' ms')
        if (state.complete) {
          picking.cancel('stopped')
          halt()
          play.disabled = pause.disabled = true
          return
        }
      } else if (authoredMotionLocks && source && rules && intervalShownAt !== undefined) {
        const adopted = sample()
        if (adopted) {
          const phase = Math.min(1, ((now - intervalShownAt) * fps) / 1_000_000)
          const movement = source.sampleMotion(adopted.frame, shownInput, rules.readAt(visibleFrame, phase))
          const accepted = rules.movement()!
          const changedAt = accepted.trajectory.length === 2 ? accepted.trajectory[1]!.from : 0
          const visibleRules = phase >= changedAt ? rules.state() : stateBeforeInterval
          view = present(visibleFrame, shownInput, visibleRules, reverse, movement)
          picking.publish(visibleFrame, view)
        }
      }
      request = requestAnimationFrame(pulse)
    } catch (error) {
      finish()
      status.textContent = String(error)
      throw error
    }
  }
  play.addEventListener(
    'click',
    () => {
      if (running || ended) return
      session.resume(clock())
      if (releaseOnResume) {
        releaseOnResume = false
        for (const action of ['left', 'right', 'jump'] as const)
          if (session.inputState()[action]) session.input(clock(), action, false)
      }
      running = true
      surface.focus()
      request = requestAnimationFrame(pulse)
    },
    options
  )
  pause.addEventListener(
    'click',
    () => {
      if (!running) return
      release()
      session.pause(clock())
      picking.cancel('paused')
      halt()
      awaitingFrame = []
      status.textContent = 'Paused'
    },
    options
  )
  stop.addEventListener(
    'click',
    () => {
      finish()
      status.textContent = 'Stopped'
    },
    options
  )
  reverseView?.addEventListener(
    'click',
    () => {
      // Install a new view of the already committed state; never advance the host clock or rules.
      try {
        reverse = !reverse
        view = present(visibleFrame, shownInput, rules?.state() ?? {}, reverse, sample())
        picking.publish(visibleFrame, view)
        surface.focus()
      } catch (error) {
        finish()
        status.textContent = String(error)
        throw error
      }
    },
    options
  )
  function download(data: unknown, filename: string) {
    const url = URL.createObjectURL(new Blob([JSON.stringify(data)], { type: 'application/json' }))
    const link = document.createElement('a')
    link.href = url
    link.download = filename
    link.click()
    setTimeout(() => URL.revokeObjectURL(url), 0)
  }
  save.addEventListener('click', () => download(receipt(), 'preview-input.json'))
  savePrefix.addEventListener('click', () => {
    const { ticksCommitted, script } = session.receipt()
    download(
      { format: 'framegantry-local-preview-prefix/2', identity, ticks: ticksCommitted, script },
      'preview-restart.json'
    )
  })
  restore.addEventListener('change', async () => {
    const file = restore.files?.[0]
    restore.value = ''
    if (!file) return
    try {
      const mayRestore = () => !running && !ended && session.receipt().ticksCommitted === 0 && !inherited
      if (!mayRestore() || file.size > 1024 + frames * 128)
        throw new Error('E_PREVIEW_PREFIX: needs a fresh preview and bounded recording')
      const prefix = readPreviewPrefix(await file.text(), identity, frames)
      if (!mayRestore()) throw new Error('E_PREVIEW_PREFIX: preview already running')
      const candidate = prepareRun(prefix)
      const frame = Math.max(0, prefix.ticks - 1)
      candidate.motion?.present(frame)
      let restoredView: PreviewView | undefined
      try {
        restoredView = present(
          frame,
          candidate.session.inputState(),
          candidate.rules?.state() ?? {},
          reverse,
          candidate.sample()
        )
      } catch (error) {
        motion?.present(Math.max(0, session.receipt().ticksCommitted - 1))
        throw error
      }
      // Swap only after validation and reconstruction. A restored prefix has
      // no live key focus, no pending physical actions and no stored picks.
      ;({ rules, session, motion, sample } = candidate)
      inherited = prefix.ticks
      releaseOnResume = true
      view = restoredView
      shownInput = session.inputState()
      visibleFrame = frame
      picking.publish(visibleFrame, view)
      play.disabled = prefix.ticks === frames
      status.textContent = 'Restored ' + prefix.ticks + ' ticks'
    } catch (error) {
      status.textContent = String(error)
    }
  })
  window.addEventListener('pagehide', finish, options)
  return { receipt }
}
