import { createPreviewSession } from './preview-session.ts'
import type { InputState } from './input.ts'

export function mount(
  surface: HTMLElement,
  fps: number,
  frames: number,
  present: (frame: number, input: InputState) => void,
  dispose: () => void
) {
  const session = createPreviewSession(fps, frames, 8)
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
    handlers.abort()
    play.disabled = pause.disabled = stop.disabled = true
    dispose()
  }
  function pulse() {
    if (!running) return
    try {
      const state = session.pulse(clock())
      if (state) {
        present(state.frame, state.input)
        status.textContent = 'Frame ' + state.frame + '; pending ticks ' + state.debt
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
    const url = URL.createObjectURL(
      new Blob([JSON.stringify(session.receipt(), null, 2)], { type: 'application/json' })
    )
    const link = document.createElement('a')
    link.href = url
    link.download = 'preview-input.json'
    link.click()
    setTimeout(() => URL.revokeObjectURL(url), 0)
  })
  window.addEventListener('pagehide', finish, options)
  return { receipt: session.receipt }
}
