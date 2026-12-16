import { createPreviewSession } from './preview-session.ts'
import type { InputState } from './input.ts'
import { createPreviewRules, type PreviewBodies, type PreviewRule } from './preview-rules.ts'
import { createPreviewPicking, type PreviewView } from './preview-picking.ts'

export function mount(
  surface: HTMLElement,
  canvas: HTMLCanvasElement,
  fps: number,
  frames: number,
  present: (frame: number, input: InputState, ruleState: Readonly<Record<string, boolean>>) => PreviewView | undefined,
  dispose: () => void,
  source?: {
    rules: readonly PreviewRule[]
    targets: readonly string[]
    lapFrames?: number
    bodyIds?: readonly string[]
    sampleBodies?: (tick: number, input: InputState) => PreviewBodies
    sampleX: (tick: number, input: InputState) => number
  }
) {
  const lapFrames = source?.lapFrames
  if (lapFrames !== undefined && (!Number.isSafeInteger(lapFrames) || lapFrames < 2))
    throw new Error('E_PREVIEW_RULE: invalid lap length')
  const rules = source && createPreviewRules(source.rules, source.targets, source.bodyIds)
  const session = createPreviewSession(fps, frames, 8, (tick, input) => {
    if (rules && source) {
      const frame = lapFrames === undefined ? tick : tick % lapFrames
      rules.step(
        tick,
        source.sampleX(frame, input),
        input.jump,
        source.sampleBodies?.(frame, input),
        lapFrames === undefined ? 0 : Math.floor(tick / lapFrames)
      )
    }
  })
  const picking = createPreviewPicking()
  let view = present(0, { left: false, right: false, jump: false }, {})
  picking.publish(0, view, false)
  const receipt = () => ({
    ...session.receipt(),
    picks: picking.receipt(),
    rules: rules?.receipt() ?? [],
    lap: rules?.lap() ?? 0
  })
  const clock = () => Math.round(performance.now() * 1000)
  const controls = document.createElement('div')
  controls.setAttribute('data-local-preview-controls', '')
  controls.style.cssText = 'position:fixed;z-index:2147483647;top:0;right:0;background:#fff;color:#111;padding:8px'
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
    session.input(clock(), action, pressed)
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
        picking.publish(0, undefined, false)
        picking.click(0, 0, running)
        return
      }
      picking.click(
        ((event.clientX - rect.left) / rect.width) * view.width,
        ((event.clientY - rect.top) / rect.height) * view.height,
        running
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
    handlers.abort()
    play.disabled = pause.disabled = stop.disabled = true
    dispose()
  }
  function pulse() {
    if (!running) return
    try {
      const state = session.pulse(clock())
      if (state) {
        view = present(state.frame, state.input, rules?.state() ?? {})
        picking.publish(state.frame, view, true)
        status.textContent =
          'Frame ' +
          state.frame +
          '; pending ticks ' +
          state.debt +
          (lapFrames === undefined ? '' : '; lap ' + ((rules?.lap() ?? 0) + 1))
        if (state.complete) {
          halt()
          play.disabled = pause.disabled = true
          return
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
  save.addEventListener('click', () => {
    const url = URL.createObjectURL(new Blob([JSON.stringify(receipt(), null, 2)], { type: 'application/json' }))
    const link = document.createElement('a')
    link.href = url
    link.download = 'preview-input.json'
    link.click()
    setTimeout(() => URL.revokeObjectURL(url), 0)
  })
  window.addEventListener('pagehide', finish, options)
  return { receipt }
}
