import { writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { parseArgs } from 'node:util'
import { EXPECTED_GL_FLAGS, findCaptureBrowser } from '@framegantry/runtime'
import puppeteer from 'puppeteer-core'
import { fps, seconds } from './src/flight.mjs'
import { compileFlight } from './render.mjs'

export function previewOptions(args) {
  const { values } = parseArgs({
    args,
    options: {
      width: { type: 'string', default: '960' },
      samples: { type: 'string', default: '24' },
      bounces: { type: 'string', default: '4' },
      frames: { type: 'string', default: '0,548,1317' }
    }
  })
  const integer = (s) => (/^\d+$/.test(s) ? Number(s) : NaN)
  const width = integer(values.width),
    height = (width * 9) / 16,
    samples = integer(values.samples),
    bounces = integer(values.bounces)
  const frames = values.frames.split(',').map(integer)
  if (
    ![width, height, samples, bounces].every((n) => Number.isSafeInteger(n) && n > 0) ||
    frames.some((n) => !Number.isInteger(n) || n < 0 || n >= fps * seconds)
  ) {
    throw Error('预览要求宽度为 16 的正整数倍，样本数和反弹次数为正整数，绝对帧号为 0 到 ' + (fps * seconds - 1))
  }
  return { shot: { width, height, samples, bounces }, frames }
}

export async function renderPreview(work, shot, frames, { root = join(work, 'preview'), output } = {}) {
  const { artifact, path } = await compileFlight(work, root, shot, frames)
  const { width, height } = shot
  const browser = await puppeteer.launch({
    executablePath: findCaptureBrowser(process.env, homedir()),
    protocolTimeout: 600000,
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
    await page.setViewport({ width, height })
    const errors = [],
      seen = new Set()
    let trace, view
    page.on('pageerror', (e) => errors.push(e.message))
    page.on('console', (m) => {
      const line = m.text()
      if (m.type() === 'error') errors.push(line)
      if (line.startsWith('estuary:pathTrace ')) trace = line
      const key = '__renderSdk:adopted-view '
      if (line.startsWith(key)) view = JSON.parse(line.slice(key.length))
    })
    await page.goto(pathToFileURL(artifact.entry).href, { timeout: 600000 })
    for (const [index, frame] of frames.entries()) {
      const { png, device } = await page
        .evaluate(
          async ({ frame, fps, width, height }) => {
            await window.__ready
            window.__timelines.estuary.time(frame / fps, false)
            const canvas = document.querySelector('canvas')
            const gl = canvas.getContext('webgl2')
            if (
              gl.isContextLost() ||
              gl.getError() !== gl.NO_ERROR ||
              canvas.width !== width ||
              canvas.height !== height
            )
              throw Error('WebGL frame unavailable')
            const info = gl.getExtension('WEBGL_debug_renderer_info')
            const png = canvas.toDataURL('image/png')
            if (!png.startsWith('data:image/png;base64,')) throw Error('PNG capture failed')
            return { png, device: info && gl.getParameter(info.UNMASKED_RENDERER_WEBGL) }
          },
          { frame, fps, width, height }
        )
        .catch((cause) => {
          throw Error(['Frame ' + frame, root, ...errors].join('\n').slice(0, 3000), { cause })
        })
      if (errors.length) throw Error(errors.join('\n').slice(0, 3000))
      if (trace !== 'estuary:pathTrace ' + JSON.stringify(shot)) throw Error('missing path trace evidence')
      // 复查最新一次采纳的机位，跳回同一帧不能沿用跳帧前的日志。
      const { x, y, z } = path[frame]
      if (view?.frame !== frame || !(Math.hypot(view.matrix[12] - x, view.matrix[13] - y, view.matrix[14] - z) <= 1e-5))
        throw Error('view diverged at ' + frame)
      if (!index) console.log(device, trace)
      const file = output ? output(frame) : join(root, seen.has(frame) ? frame + '-' + index + '.png' : frame + '.png')
      seen.add(frame)
      writeFileSync(file, Buffer.from(png.split(',')[1], 'base64'))
      console.log(file)
    }
    console.log('预览目录', root)
  } finally {
    await browser.close()
  }
}
