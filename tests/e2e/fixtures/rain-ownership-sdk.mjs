import assert from 'node:assert/strict'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { compileAssembly, loadTheme } from '@framegantry/sdk'
import puppeteer from 'puppeteer-core'

const root = process.cwd()
const themeId = 'dark-grid'
const outDir = join(root, 'out/rain-owner')
mkdirSync(outDir, { recursive: true })
const width = 320
const height = 180
const fps = 24
const component = (path, startFrame, durationFrames, x, label) => ({
  path,
  startFrame,
  durationFrames,
  rect: { x, y: 0, w: width / 2, h: height },
  stage: 'three',
  component: { id: 'shot.rain-shelter', version: '1.0.0' },
  slots: { label: JSON.stringify(label) }
})
const rain = { shelterRects: [], activeSeconds: [0.25, 0.5] }
const dry = { rainRect: null, shelterRects: [], activeSeconds: [0, 0.5] }
const layers = [
  component('wet-yard', 0, 12, 0, rain),
  component('new-yard', 12, 12, 0, dry),
  component('other-yard', 0, 24, width / 2, dry)
]
const build = (name, layers) =>
  compileAssembly(
    {
      assemblyVersion: 'qpa/1.1.0',
      composition: { id: 'rain-owner', width, height, fps, durationFrames: 24, seed: 8 },
      theme: { base: themeId, overrides: { 'post.grain.amount': '0' } },
      components: layers
    },
    { root, outDir: join(outDir, name), themeId, theme: loadTheme(root, themeId) }
  )
const ordinary = await build('ordinary', layers)
const reversed = await build('reversed', [...layers].reverse())

const executablePath = process.env.FRAMEGANTRY_CONTACT_CHROME
assert.ok(executablePath)
const browser = await puppeteer.launch({
  executablePath,
  protocolTimeout: 16_000,
  args: [
    '--no-sandbox',
    '--disable-dev-shm-usage',
    '--allow-file-access-from-files',
    '--use-gl=angle',
    '--use-angle=gl-egl'
  ]
})
try {
  const errors = []
  const open = async (entry) => {
    const page = await browser.newPage()
    page.on('pageerror', (e) => errors.push(String(e)))
    await page.setViewport({ width, height })
    await page.goto(pathToFileURL(entry).href, { waitUntil: 'load', timeout: 15_000 })
    await page.evaluate(async () => {
      await window.__ready
    })
    return page
  }
  const sample = async (page, frame) => {
    await page.evaluate(
      (frame, fps) => {
        window.__timelines['rain-owner'].time(frame / fps)
      },
      frame,
      fps
    )
    return Buffer.from(await page.screenshot())
  }
  const warm = await open(ordinary.artifact.entry)
  const pre = await sample(warm, 5)
  const wet = await sample(warm, 6)
  await sample(warm, 11)
  const cut = await sample(warm, 12)
  assert.deepEqual(await sample(warm, 6), wet)
  const points = { wet: [80, 90], outside: [136, 90], separate: [240, 90] }
  // Read the delivered PNG, not a canvas that omits the composition layers.
  // This is browser-native decoding; the installed SDK needs no test-only package.
  const table = await warm.evaluate(
    async ({ frames, points, width, height }) => {
      const canvas = new OffscreenCanvas(width, height)
      const context = canvas.getContext('2d', { willReadFrequently: true })
      if (!context) throw new Error('could not read captured pixels')
      const result = Object.fromEntries(Object.keys(points).map((name) => [name, []]))
      for (const source of frames) {
        const bytes = Uint8Array.from(atob(source), (character) => character.charCodeAt(0))
        const bitmap = await createImageBitmap(new Blob([bytes], { type: 'image/png' }))
        try {
          if (bitmap.width !== width || bitmap.height !== height) throw new Error('unexpected capture size')
          context.clearRect(0, 0, width, height)
          context.drawImage(bitmap, 0, 0)
          for (const [name, [x, y]] of Object.entries(points))
            result[name].push([...context.getImageData(x, y, 1, 1).data])
        } finally {
          bitmap.close()
        }
      }
      return result
    },
    { frames: [pre, wet, cut].map((frame) => frame.toString('base64')), points, width, height }
  )
  await warm.close()
  const cold = await open(ordinary.artifact.entry)
  assert.deepEqual(await sample(cold, 12), cut, 'new scene at the cut must match the cold seek')
  await cold.close()
  const reverse = await open(reversed.artifact.entry)
  assert.deepEqual(await sample(reverse, 6), wet, 'disjoint world scopes do not change with declaration order')
  assert.deepEqual(await sample(reverse, 12), cut)
  await reverse.close()
  assert.deepEqual(errors, [])
  assert.notDeepEqual(table.wet[0], table.wet[1], 'rain must change the center within its actual coverage')
  assert.deepEqual(table.wet[0], table.wet[2], 'new dry local surface does not inherit the preceding rain')
  assert.deepEqual(table.outside[0], table.outside[1], 'outside the rain rect stays untouched')
  assert.deepEqual(table.separate[0], table.separate[1], 'equal local surface ids may not mix even in one output')
  assert.deepEqual(table.separate[1], table.separate[2])
  writeFileSync(join(outDir, 'ownership.json'), JSON.stringify(table, null, 2))
} finally {
  await browser.close()
}
