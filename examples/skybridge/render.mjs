import { cpSync, mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { parseArgs } from 'node:util'
import { compileAssembly } from '@framegantry/compiler'
import { findCaptureBrowser } from '@framegantry/runtime'
import puppeteer from 'puppeteer-core'

const { values } = parseArgs({
  options: {
    mode: { type: 'string', default: 'trace' },
    width: { type: 'string', default: '640' },
    height: { type: 'string', default: '360' },
    samples: { type: 'string', default: '8' },
    bounces: { type: 'string', default: '4' },
    frames: { type: 'string', default: '0' },
    raw: { type: 'boolean', default: false }
  }
})
const { mode } = values
const frames = values.frames.split(',').map((s) => (/^[0-9]+$/.test(s) ? Number(s) : NaN))
const width = Number(values.width),
  height = Number(values.height),
  samples = Number(values.samples),
  bounces = Number(values.bounces)
const fps = 24,
  durationFrames = 96
if (
  !['clay', 'raster', 'trace'].includes(mode) ||
  ![width, height, samples, bounces].every((n) => Number.isSafeInteger(n) && n > 0) ||
  frames.some((n) => !Number.isInteger(n) || n < 0 || n >= durationFrames)
)
  throw Error(
    '用法：node examples/skybridge/render.mjs --mode clay|raster|trace --width 640 --height 360 --samples 8 --bounces 4 --frames 0,24 （帧号范围 0 到 95）'
  )
const toolchainRoot = resolve(import.meta.dirname, '../..')
mkdirSync(join(toolchainRoot, 'out'), { recursive: true })
const root = mkdtempSync(join(toolchainRoot, 'out/skybridge-' + mode + '-'))
const component = join(root, 'components/shots/skybridge')
cpSync(join(import.meta.dirname, 'src'), join(component, 'src'), { recursive: true })
const shot = { mode, width, height, samples, bounces, denoise: !values.raw }
writeFileSync(join(component, 'src/shot.mjs'), 'export default ' + JSON.stringify(shot))
const theme = {
  id: 'skybridge',
  primitives: {},
  semantic: {
    'color.surface': '#b7ada2',
    'color.accent': '#247fa6',
    'color.text': '#ffffff',
    'color.muted': '#55616d',
    'color.road': '#363640',
    'color.gravel': '#5f6063',
    'color.dust': '#999086',
    'color.stone': '#948f89',
    'color.chalk': '#bfb7b1',
    'color.wash': '#666164',
    'material.roughness': '0.4',
    'material.metalness': '0.1',
    'light.key.intensity': '1.4',
    'light.key.color': '#ffffff',
    'light.fill.intensity': '0.5',
    'light.fill.color': '#aec8fe',
    'light.ambient.intensity': '0.35',
    'light.ambient.color': '#ffffff',
    'light.shadow.softness': '0.35',
    'camera.fov': '34',
    'camera.near': '0.3',
    'camera.far': '600',
    'post.bloom.threshold': '0.65',
    'post.bloom.strength': '0',
    'post.grain.amount': '0',
    'post.vignette': '0',
    'post.dof.aperture': '0',
    'post.dof.focus': '6',
    'post.dof.range': '3.2',
    // 两张 RGBA16F 累积图按分辨率分配，重用同一时刻的车辆姿态。
    ...(mode === 'trace'
      ? {}
      : {
          'sampling.count': '8',
          'sampling.pixel': '0.59',
          'sampling.occlusion': '360',
          'sampling.maxScratchBytes': String(256 * 1024 * 1024),
          'post.occlusion.radius': '1.5',
          'post.occlusion.strength': '1'
        })
  }
}
const manifest = {
  manifestVersion: '1.2.0',
  id: 'shot.skybridge',
  version: '1.0.0',
  modality: 'three',
  granularity: 'shot',
  inputs: [],
  children: null,
  themeTokens: { consumes: Object.keys(theme.semantic), optional: [] },
  assets: [],
  license: { source: 'Procedural pedestrian bridge', license: 'All rights reserved', redistributable: false },
  timing: {},
  randomness: { usesSeed: true },
  acceptance: {},
  failureHints: {},
  capabilities: { requiresThree: true, requiresWebGL: true, requiresPixi: false, perFrameRender: true },
  drawContract: { perFrameRender: true, awaitReady: true, deterministic: true }
}
const assembly = {
  assemblyVersion: 'qpa/1.1.0',
  composition: { id: 'skybridge', width, height, fps, durationFrames, seed: 714 },
  theme: { base: theme.id },
  components: [{ path: 'bridge', stage: 'three', component: { id: manifest.id, version: manifest.version }, slots: {} }]
}
writeFileSync(join(component, 'manifest.json'), JSON.stringify(manifest))
writeFileSync(join(root, 'input.json'), JSON.stringify({ assembly, theme, shot, frames }, null, 2))
const { artifact } = await compileAssembly(assembly, {
  root,
  toolchainRoot,
  outDir: join(root, 'capture'),
  theme,
  themeId: theme.id,
  pathTracing: mode === 'trace'
})
const browser = await puppeteer.launch({
  executablePath: findCaptureBrowser(process.env, homedir()),
  protocolTimeout: 600000,
  args: [
    '--disable-dev-shm-usage',
    '--allow-file-access-from-files',
    '--use-gl=angle',
    '--use-angle=gl-egl',
    '--enable-gpu',
    '--ignore-gpu-blocklist'
  ]
})
try {
  const page = await browser.newPage()
  await page.setViewport({ width, height })
  const errors = []
  page.on('pageerror', (e) => errors.push(e.message))
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(m.text())
  })
  await page.goto(pathToFileURL(artifact.entry).href, { timeout: 600000 })
  for (const [i, frame] of frames.entries()) {
    const { png, device } = await page
      .evaluate(
        async ({ frame, fps, width, height }) => {
          await window.__ready
          window.__timelines.skybridge.time(frame / fps, false)
          const canvas = document.querySelector('canvas')
          const gl = canvas.getContext('webgl2')
          const error = gl.getError()
          if (gl.isContextLost() || error !== gl.NO_ERROR || canvas.width !== width || canvas.height !== height)
            throw Error(
              'WebGL frame unavailable, error ' +
                error +
                ', lost ' +
                gl.isContextLost() +
                ', size ' +
                canvas.width +
                '×' +
                canvas.height
            )
          const debug = gl.getExtension('WEBGL_debug_renderer_info')
          const png = canvas.toDataURL('image/png')
          if (!png.startsWith('data:image/png;base64,')) throw Error('PNG capture failed')
          return { png, device: debug && gl.getParameter(debug.UNMASKED_RENDERER_WEBGL) }
        },
        { frame, fps, width, height }
      )
      .catch((cause) => {
        throw Error(['Frame ' + frame, root, ...errors].join('\n').slice(0, 3000), { cause })
      })
    if (errors.length) throw Error(errors.join('\n').slice(0, 3000))
    if (!i) console.log(device)
    const file = join(root, i + '-frame-' + frame + '.png')
    writeFileSync(file, Buffer.from(png.split(',')[1], 'base64'))
    console.log(file)
  }
} finally {
  await browser.close()
}
