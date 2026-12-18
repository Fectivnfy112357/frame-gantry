import assert from 'node:assert/strict'
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { compileAssembly, loadTheme } from '@framegantry/sdk'
import puppeteer from 'puppeteer-core'

const root = process.cwd()
const themeId = 'dark-grid'
const theme = loadTheme(root, themeId)
const browser = await puppeteer.launch({
  executablePath: process.env.FRAMEGANTRY_CONTACT_CHROME,
  args: ['--no-sandbox', '--allow-file-access-from-files', '--use-gl=angle', '--use-angle=gl-egl']
})
try {
  for (const [kind, stage] of [
    ['game-race', 'three'],
    ['sprite-runner', 'pixi']
  ]) {
    const doc = {
      assemblyVersion: 'qpa/1.1.0',
      composition: { id: 'prefix-' + kind, width: 640, height: 360, fps: 24, durationFrames: 48, seed: 7 },
      theme: { base: themeId },
      components: [{ path: 'shot', stage, component: { id: 'shot.' + kind, version: '1.0.0' } }]
    }
    const compile = (tag) =>
      compileAssembly(doc, {
        root,
        theme,
        themeId,
        outDir: join(root, 'out', 'preview-viewport', kind, tag),
        localPreviewInstance: 'shot'
      })
    const landscape = await compile('landscape')
    const page = await browser.newPage()
    if (kind === 'game-race') {
      // Observe the real component's already adopted state, without replacing its solver.
      await page.evaluateOnNewDocument(() => {
        let module
        Object.defineProperty(window, '__rc_0', {
          get: () => module,
          set(value) {
            const component = value.default
            module = {
              ...value,
              default: {
                ...component,
                drawAt(ctx) {
                  component.drawAt(ctx)
                  const race = ctx.el.__race
                  if (race?.sample?.root) window.__adoptedVehicleRoot = structuredClone(race.sample.root)
                }
              }
            }
          }
        })
      })
    }
    const go = async (build, width, height) => {
      assert.ok(build.localPreviewEntry)
      await page.setViewport({ width, height })
      await page.goto(pathToFileURL(build.localPreviewEntry).href)
      await page.evaluate(() => window.__ready)
    }
    await go(landscape, 640, 360)
    const press = (label) =>
      page.evaluate(
        (label) =>
          [...document.querySelectorAll('[data-local-preview-controls] button')]
            .find((el) => el.textContent === label)
            .click(),
        label
      )
    const observe = () =>
      page.evaluate(() => ({
        receipt: window.__framegantryLocalPreview.receipt(),
        root: window.__adoptedVehicleRoot ?? null,
        canvas: [...document.querySelectorAll('canvas')].map((c) => [c.width, c.height])
      }))
    await press('Play')
    await page.keyboard.down('Space')
    await page.waitForFunction(() => window.__framegantryLocalPreview.receipt().ticksCommitted >= 7)
    await press('Pause')
    await page.keyboard.up('Space')
    const original = await observe()
    assert.ok(original.receipt.script.some(({ jump }) => jump))
    if (kind === 'game-race') assert.ok(original.root?.worldVelocity.some((component) => component !== 0))
    const saved = await page.evaluate(async () => {
      const create = URL.createObjectURL
      const downloaded = new Promise((resolve) => {
        URL.createObjectURL = (blob) => {
          resolve(blob.text())
          return create(blob)
        }
      })
      try {
        ;[...document.querySelectorAll('button')].find((button) => button.textContent === 'Save restart point').click()
        return await downloaded
      } finally {
        URL.createObjectURL = create
      }
    })
    const file = join(root, 'viewport-prefix-' + kind + '.json')
    writeFileSync(file, saved)
    const restore = async () => {
      await (await page.$('input[aria-label="Restore restart point"]')).uploadFile(file)
      await page.waitForFunction(() =>
        /Restored|E_PREVIEW_PREFIX/.test(document.querySelector('[data-local-preview-controls] output').textContent)
      )
      return page.$eval('[data-local-preview-controls] output', (el) => el.textContent)
    }
    await go(landscape, 640, 360)
    assert.match(await restore(), /^Restored [0-9]+ ticks$/)
    const same = await observe()
    assert.equal(same.receipt.inheritedTicks, original.receipt.ticksCommitted)
    assert.deepEqual(same.receipt.script, original.receipt.script)
    Object.assign(doc.composition, { width: 360, height: 640 })
    await go(await compile('portrait'), 360, 640)
    const portrait = await restore()
    const changed = await observe()
    if (kind === 'game-race') {
      assert.match(portrait, /^Restored [0-9]+ ticks$/)
      assert.ok(changed.root)
      assert.deepEqual(changed.root, same.root, 'world-space root and velocity must not depend on the view dimensions')
      assert.deepEqual(changed.root, original.root)
      assert.deepEqual(changed.receipt.motion, same.receipt.motion)
      assert.notDeepEqual(changed.canvas, same.canvas)
      doc.composition.fps = 30
      await go(await compile('changed-source-time'), 360, 640)
      assert.match(await restore(), /E_PREVIEW_PREFIX/)
      assert.equal((await observe()).receipt.ticksCommitted, 0)
    } else {
      assert.match(portrait, /E_PREVIEW_PREFIX/)
      assert.equal(changed.receipt.ticksCommitted, 0)
    }
    console.log(JSON.stringify({ kind, originalTicks: original.receipt.ticksCommitted, portrait, root: changed.root }))
    await page.close()
  }
} finally {
  await browser.close()
}
