import assert from 'node:assert/strict'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { compileAssembly, loadTheme } from '@framegantry/sdk'
import puppeteer from 'puppeteer-core'

const root = process.cwd()
const themeId = 'dark-grid'
const composition = { id: 'live-race', width: 640, height: 360, fps: 24, durationFrames: 80, seed: 7 }
const doc = {
  assemblyVersion: 'qpa/1.1.0',
  composition,
  theme: { base: themeId },
  components: [{ path: 'race', stage: 'three', component: { id: 'shot.game-race', version: '1.0.0' } }]
}
const result = await compileAssembly(doc, {
  root,
  outDir: join(root, 'out/vehicle-live'),
  themeId,
  theme: loadTheme(root, themeId),
  localPreviewInstance: 'race'
})
assert.ok(result.localPreviewEntry)
const browser = await puppeteer.launch({
  executablePath: process.env.FRAMEGANTRY_CONTACT_CHROME,
  args: ['--no-sandbox', '--allow-file-access-from-files', '--use-gl=angle', '--use-angle=gl-egl']
})
try {
  const page = await browser.newPage()
  const errors = []
  page.on('pageerror', (error) => errors.push(String(error)))
  await page.setViewport({ width: composition.width, height: composition.height })
  await page.goto(pathToFileURL(result.artifact.entry).href)
  assert.equal(
    await page.evaluate(async () => {
      await window.__ready
      return typeof window.__framegantryLocalPreview
    }),
    'undefined',
    'the capture page cannot open a live solver'
  )
  await page.goto(pathToFileURL(result.localPreviewEntry).href)
  assert.equal(
    await page.evaluate(async () => {
      await window.__ready
      return window.__framegantryLocalPreview.receipt().motion.sourceTicks
    }),
    0
  )
  const select = (label) =>
    page.evaluate(
      (name) =>
        [...document.querySelectorAll('[data-local-preview-controls] button')]
          .find((button) => button.textContent === name)
          .click(),
      label
    )
  await select('Play')
  await page.keyboard.down('Space')
  await page.waitForFunction(
    () =>
      window.__framegantryLocalPreview.receipt().motion.sourceTicks >= 7 &&
      Number(document.querySelector('#__inst_0 strong')?.textContent) > 0
  )
  await select('Pause')
  await page.keyboard.up('Space')
  const committed = await page.evaluate(() => window.__framegantryLocalPreview.receipt())
  assert.equal(committed.motion.sourceTicks, committed.ticksCommitted - 1)
  assert.equal(committed.motion.evaluations, committed.motion.sourceTicks + 1)
  assert.ok(
    committed.script.some(({ jump }) => jump),
    'a real keyboard event was adopted'
  )
  await new Promise((resolve) => setTimeout(resolve, 150))
  const parked = await page.evaluate(() => window.__framegantryLocalPreview.receipt())
  assert.equal(parked.motion.sourceTicks, committed.motion.sourceTicks)
  assert.equal(parked.motion.eventDigest, committed.motion.eventDigest)
  assert.deepEqual(errors, [])
  console.log(JSON.stringify(committed.motion))
} finally {
  await browser.close()
}
