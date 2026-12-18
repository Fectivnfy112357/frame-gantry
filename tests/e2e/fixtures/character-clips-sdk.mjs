import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { compileAssembly, loadTheme } from '@framegantry/sdk'
import puppeteer from 'puppeteer-core'

const root = process.cwd()
const themeId = 'dark-grid'
const browser = await puppeteer.launch({
  executablePath: process.env.FRAMEGANTRY_CONTACT_CHROME,
  protocolTimeout: 18_000,
  args: ['--no-sandbox', '--allow-file-access-from-files', '--use-gl=angle', '--use-angle=gl-egl']
})
const audit = []
try {
  for (const id of ['character', 'character-action']) {
    const outDir = join(root, 'out', 'character-clips', id)
    mkdirSync(outDir, { recursive: true })
    const comp = {
      path: 'figure',
      stage: 'three',
      component: { id: 'shot.' + id, version: '1.0.0' },
      ...(id === 'character-action' ? { slots: { label: 'arms' } } : {})
    }
    const theme = loadTheme(root, themeId)
    const { artifact } = await compileAssembly(
      {
        assemblyVersion: 'qpa/1.1.0',
        theme: { base: themeId },
        composition: { id, width: 640, height: 360, fps: 24, durationFrames: 48, seed: 7 },
        components: [comp]
      },
      { root, theme, themeId, outDir }
    )
    const page = await browser.newPage()
    try {
      const errors = []
      page.on('pageerror', (error) => errors.push(String(error)))
      await page.setViewport({ width: 640, height: 360 })
      console.info(id + ': opening installed artifact')
      await page.goto(pathToFileURL(artifact.entry).href, { waitUntil: 'load', timeout: 15_000 })
      await page.evaluate(async () => {
        await window.__ready
      })
      const shot = async (frame) => {
        await page.evaluate(
          (id, frame) => {
            window.__timelines[id].time(frame / 24)
          },
          id,
          frame
        )
        return Buffer.from(await page.screenshot())
      }
      console.info(id + ': capturing cold seek')
      const direct = await shot(12)
      const neutral = await shot(0)
      console.info(id + ': capturing after ordered seek')
      await page.evaluate((id) => {
        for (let frame = 1; frame < 12; frame++) window.__timelines[id].time(frame / 24)
      }, id)
      const ordered = await shot(12)
      assert.deepEqual(direct, ordered, id + ' pose depends on prior seeks')
      assert.notDeepEqual(neutral, ordered, id + ' did not produce a visible pose change')
      assert.deepEqual(errors, [])
      for (const [name, png] of [
        ['neutral', neutral],
        ['direct', direct],
        ['ordered', ordered]
      ]) {
        writeFileSync(join(outDir, name + '.png'), png)
      }
      audit.push({ id, sha256: createHash('sha256').update(ordered).digest('hex') })
    } finally {
      await page.close()
    }
  }
  writeFileSync(join(root, 'out', 'character-clips', 'receipt.json'), JSON.stringify(audit, null, 2))
} finally {
  await browser.close()
}
