import assert from 'node:assert/strict'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { compileAssembly, loadTheme } from '@framegantry/sdk'
import { PNG } from 'pngjs'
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
  await warm.close()
  const cold = await open(ordinary.artifact.entry)
  assert.deepEqual(await sample(cold, 12), cut, 'new scene at the cut must match the cold seek')
  await cold.close()
  const reverse = await open(reversed.artifact.entry)
  assert.deepEqual(await sample(reverse, 6), wet, 'disjoint world scopes do not change with declaration order')
  assert.deepEqual(await sample(reverse, 12), cut)
  await reverse.close()
  assert.deepEqual(errors, [])
  const px = (image, x, y) => {
    const data = PNG.sync.read(image).data
    return [...data.subarray(4 * (y * width + x), 4 * (y * width + x) + 4)]
  }
  const points = { wet: [80, 90], outside: [136, 90], separate: [240, 90] }
  const table = Object.fromEntries(
    Object.entries(points).map(([name, [x, y]]) => [name, [pre, wet, cut].map((image) => px(image, x, y))])
  )
  assert.notDeepEqual(table.wet[0], table.wet[1], 'rain must change the center within its actual coverage')
  assert.deepEqual(table.wet[0], table.wet[2], 'new dry local surface does not inherit the preceding rain')
  assert.deepEqual(table.outside[0], table.outside[1], 'outside the rain rect stays untouched')
  assert.deepEqual(table.separate[0], table.separate[1], 'equal local surface ids may not mix even in one output')
  assert.deepEqual(table.separate[1], table.separate[2])
  writeFileSync(join(outDir, 'ownership.json'), JSON.stringify(table, null, 2))
} finally {
  await browser.close()
}
