import assert from 'node:assert/strict'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { writeFileSync } from 'node:fs'
import { compileAssembly, loadTheme } from '@framegantry/sdk'
import puppeteer from 'puppeteer-core'

const root = process.cwd()
const themeId = 'dark-grid'
const dimensions = { width: 162, height: 210 }
// Preview seeks whole frames: this second is frame 10 at 24 fps and 25 at 60 fps.
const commonSeconds = 5 / 12
const panel = { x: 25, y: 14, w: 90, h: 172 }
const browser = await puppeteer.launch({
  executablePath: process.env.FRAMEGANTRY_CONTACT_CHROME,
  protocolTimeout: 18_000,
  args: ['--no-sandbox', '--allow-file-access-from-files', '--disable-gpu']
})

try {
  const samples = []
  for (const [fps, startFrame] of [
    [24, 12],
    [60, 30]
  ]) {
    const outDir = join(root, 'out', 'brush-seconds', String(fps))
    const { artifact } = await compileAssembly(
      {
        assemblyVersion: 'qpa/1.1.0',
        theme: { base: themeId },
        composition: { id: 'brush-seconds', ...dimensions, fps, durationFrames: 3 * fps, seed: 7 },
        components: [
          {
            path: 'brush',
            stage: 'dom',
            rect: panel,
            startFrame,
            durationFrames: 2 * fps,
            component: { id: 'effect.brush-stroke', version: '1.0.0' },
            slots: { text: 'Ink' }
          }
        ]
      },
      { root, theme: loadTheme(root, themeId), themeId, outDir }
    )
    const page = await browser.newPage()
    try {
      await page.setViewport(dimensions)
      const errors = []
      page.on('pageerror', (e) => errors.push(String(e)))
      await page.goto(pathToFileURL(artifact.entry).href)
      const sample = async (seconds) =>
        page.evaluate(
          async (local, start, fps) => {
            await window.__ready
            window.__timelines['brush-seconds'].time((start + local * fps) / fps)
            const root = document.querySelector('[data-instance="brush"]')
            const svg = root.querySelector('svg'),
              path = svg.querySelector('path'),
              ink = svg.querySelector('circle')
            const dash = Number(path.getAttribute('stroke-dashoffset'))
            const actual = [Number(ink.getAttribute('cx')), Number(ink.getAttribute('cy'))]
            const progress = 1 - dash / Number(path.getAttribute('stroke-dasharray').split(' ')[0])
            const target = path.getPointAtLength(path.getTotalLength() * progress)
            const bounds = svg.getBoundingClientRect()
            const parent = root.getBoundingClientRect()
            return {
              actual,
              dash,
              progress,
              error: Math.hypot(actual[0] - target.x, actual[1] - target.y),
              within:
                bounds.x >= parent.x &&
                bounds.y >= parent.y &&
                bounds.right <= parent.right &&
                bounds.bottom <= parent.bottom,
              text: root.textContent,
              hidden: getComputedStyle(path).display === 'none'
            }
          },
          seconds,
          startFrame,
          fps
        )
      const first = await sample(commonSeconds)
      assert.equal(first.within, true)
      assert.equal(first.hidden, false)
      assert.equal(first.text, 'Ink · stroke 42%')
      assert.ok(first.error < 1)
      const image = Buffer.from(await page.screenshot())
      assert.equal((await sample(1)).hidden, true)
      assert.equal((await sample(0.9)).hidden, false)
      const again = await sample(commonSeconds)
      assert.deepEqual(again, first)
      assert.deepEqual(Buffer.from(await page.screenshot()), image)
      assert.deepEqual(errors, [])
      samples.push({ first, image })
      writeFileSync(join(outDir, 'brush.png'), image)
    } finally {
      await page.close()
    }
  }
  assert.equal(samples[0].first.text, samples[1].first.text)
  assert.ok(Math.abs(samples[0].first.dash - samples[1].first.dash) < 1e-9)
  assert.deepEqual(samples[0].image, samples[1].image)
} finally {
  await browser.close()
}
