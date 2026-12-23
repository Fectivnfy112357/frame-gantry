import { renameSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { EXPECTED_GL_FLAGS, findCaptureBrowser } from '@framegantry/runtime'
import { probeMedia } from '@framegantry/postprocess'
import puppeteer from 'puppeteer-core'
import { run } from '../../scripts/example-runner.mjs'
import { fps, seconds } from './src/flight.mjs'
import { compileFlight } from './render.mjs'
import { frameStream } from './hybrid-stream.mjs'

async function capture({ shot, frames, fps, url }) {
  await window.__ready
  const canvas = document.querySelector('canvas')
  const gl = canvas.getContext('webgl2')
  const { width, height } = shot
  const pixels = new Uint8Array(width * height * 4)
  const debug = gl.getExtension('WEBGL_debug_renderer_info')
  const device = debug && gl.getParameter(debug.UNMASKED_RENDERER_WEBGL)
  let previous
  for (const [index, frame] of frames.entries()) {
    window.__timelines.estuary.time(frame / fps, false)
    if (
      gl.isContextLost() ||
      canvas.width !== width ||
      canvas.height !== height ||
      gl.drawingBufferWidth !== width ||
      gl.drawingBufferHeight !== height
    )
      throw Error('WebGL frame unavailable ' + frame)
    gl.readPixels(0, 0, width, height, gl.RGBA, gl.UNSIGNED_BYTE, pixels)
    const error = gl.getError()
    if (error !== gl.NO_ERROR || gl.isContextLost()) throw Error('WebGL readback failed ' + frame + ' ' + error)
    // fetch 创建请求时复制像素，因此下一帧可以复用同一缓冲。最多允许一帧等待写入。
    if (previous && !(await previous)) throw Error('frame upload failed ' + (index - 1))
    previous = fetch(url + index, { method: 'POST', body: pixels, credentials: 'omit' }).then(
      (res) => res.ok,
      () => false
    )
    console.log('estuary:readback ' + index)
  }
  if (!(await previous)) throw Error('last frame upload failed')
  return device
}

async function draw(entry, stream, frames, shot, path, preview) {
  const browser = await puppeteer.launch({
    executablePath: findCaptureBrowser(process.env, homedir()),
    protocolTimeout: 900000,
    args: [
      '--disable-dev-shm-usage',
      '--allow-file-access-from-files',
      ...EXPECTED_GL_FLAGS,
      '--enable-gpu',
      '--ignore-gpu-blocklist'
    ]
  })
  try {
    const page = await browser.newPage()
    await page.setViewport({ width: shot.width, height: shot.height })
    let view,
      trace,
      last = performance.now()
    const views = [],
      errors = []
    page.on('pageerror', (e) => errors.push(e.message))
    page.on('console', (m) => {
      const line = m.text()
      if (m.type() === 'error') errors.push(line)
      if (line.startsWith('estuary:hybrid ')) trace = line
      if (line.startsWith('__renderSdk:adopted-view ')) view = line
      if (line.startsWith('estuary:readback ')) {
        const i = Number(line.split(' ')[1])
        if (i !== views.length || !view) errors.push('missing view at ' + i)
        views.push(view)
        const now = performance.now()
        if (preview || (i + 1) % 60 === 0) console.log('frame', frames[i], (now - last).toFixed(1), 'ms')
        last = now
      }
    })
    await page.goto(pathToFileURL(entry).href, { timeout: 600000 })
    const device = await page.evaluate(capture, { shot, frames, fps, url: stream.url }).catch((cause) => {
      throw Error(['capture failed', ...errors].join('\n').slice(0, 3000), { cause })
    })
    if (errors.length) throw Error(errors.join('\n').slice(0, 3000))
    if (trace !== 'estuary:hybrid ' + JSON.stringify(shot) || views.length !== frames.length)
      throw Error('missing hybrid capture evidence')
    for (const [i, frame] of frames.entries()) {
      const observed = JSON.parse(views[i].slice('__renderSdk:adopted-view '.length))
      const { x, y, z } = path[frame]
      if (
        observed.frame !== frame ||
        !(Math.hypot(observed.matrix[12] - x, observed.matrix[13] - y, observed.matrix[14] - z) <= 1e-5)
      )
        throw Error('view diverged at ' + frame)
    }
    console.log(device, trace)
    return views
  } finally {
    await browser.close()
  }
}

export async function renderHybrid(work, frames) {
  const root = join(work, 'preview')
  const shot = { width: 1920, height: 1080, hybrid: true }
  const movie = frames === undefined ? join(work, 'Neon-Estuary-hybrid.mp4') : null
  frames ??= Array.from({ length: fps * seconds }, (_, i) => i)
  if (!frames.length || frames.some((f) => !Number.isInteger(f) || f < 0 || f >= fps * seconds))
    throw Error('invalid frame range')
  const { artifact, path } = await compileFlight(work, root, shot, frames)
  if (movie) run('examples/estuary/sound.py', [root])
  const stream = await frameStream(root, shot, movie, frames.length)
  try {
    const views = await draw(artifact.entry, stream, frames, shot, path, !movie)
    await stream.finish()
    writeFileSync(join(root, 'views.log'), views.join('\n') + '\n')
  } finally {
    await stream.close()
  }
  if (!movie) {
    const seen = new Set()
    for (const [i, frame] of frames.entries()) {
      const file = join(root, seen.has(frame) ? frame + '-' + i + '.png' : frame + '.png')
      renameSync(join(root, 'readback-' + i + '.png'), file)
      seen.add(frame)
      console.log(file)
    }
    return
  }
  const { streams, format } = await probeMedia(movie)
  const video = streams.find((s) => s.codecType === 'video'),
    audio = streams.find((s) => s.codecType === 'audio')
  if (
    video?.width !== shot.width ||
    video.height !== shot.height ||
    video.avgFrameRate !== fps + '/1' ||
    video.nbFrames !== frames.length ||
    audio?.channels !== 2 ||
    audio.sampleRate !== 48000 ||
    Math.abs(format.durationSec - seconds) > 0.001
  )
    throw Error('invalid hybrid film')
  console.log(movie)
  return movie
}
