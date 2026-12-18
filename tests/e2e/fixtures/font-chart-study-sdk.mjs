import assert from 'node:assert/strict'
import { cpSync, mkdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { compileAssembly, loadTheme } from '@framegantry/sdk'
import puppeteer from 'puppeteer-core'

const root = process.cwd()
const examples = join(root, 'node_modules/@framegantry/sdk/examples/scenery')
const component = join(root, 'components/shots/font-chart')
mkdirSync(component, { recursive: true })
cpSync(join(examples, 'components/shots/font-chart'), component, { recursive: true })
mkdirSync(join(component, 'assets'), { recursive: true })
cpSync(process.argv[2], join(component, 'assets/chart.woff2'))
const input = JSON.parse(readFileSync(join(examples, 'font-chart-study.json'), 'utf8'))
const browser = await puppeteer.launch({
  executablePath: process.env.FRAMEGANTRY_CONTACT_CHROME,
  args: ['--no-sandbox', '--allow-file-access-from-files', '--disable-gpu']
})
try {
  const results = []
  for (const [width, height] of [
    [420, 130],
    [102, 320],
    [102, 115]
  ]) {
    const doc = { ...input, composition: { ...input.composition, width, height } }
    const { artifact } = await compileAssembly(doc, {
      root,
      theme: loadTheme(root, input.theme.base),
      themeId: input.theme.base,
      outDir: join(root, 'out', 'font-chart-study', width + 'x' + height)
    })
    const page = await browser.newPage()
    const errors = []
    page.on('pageerror', (error) => errors.push(String(error)))
    try {
      await page.setViewport({ width, height })
      await page.goto(pathToFileURL(artifact.entry).href)
      results.push(
        await page.evaluate(async () => {
          await window.__ready
          window.__timelines['font-chart-study'].time(1 / 24)
          const root = document.querySelector('[data-instance="chart"]')
          return { ...JSON.parse(root.textContent), glyphPaths: root.querySelectorAll('svg path').length }
        })
      )
      const screenshot = Buffer.from(await page.screenshot({ omitBackground: true })).toString('base64')
      const ink = await page.evaluate(async (png) => {
        const image = new Image()
        image.src = 'data:image/png;base64,' + png
        await image.decode()
        const canvas = document.createElement('canvas')
        canvas.width = image.width
        canvas.height = image.height
        const context = canvas.getContext('2d')
        context.drawImage(image, 0, 0)
        const pixels = context.getImageData(0, 0, image.width, image.height).data
        let chartInk = 0
        let captionInk = 0
        let untouched = 0
        let blended = 0
        const [r, g, b, a] = pixels
        for (let i = 0; i < pixels.length; i += 4) {
          if (pixels[i] === 226 && pixels[i + 1] === 232 && pixels[i + 2] === 240) {
            if (Math.floor(i / 4 / image.width) >= 68) captionInk++
            else chartInk++
          }
          if (pixels[i] === r && pixels[i + 1] === g && pixels[i + 2] === b && pixels[i + 3] === a) untouched++
          if (
            Math.floor(i / 4 / image.width) < 32 &&
            pixels[i] > r &&
            pixels[i] < 226 &&
            pixels[i + 1] > g &&
            pixels[i + 1] < 232 &&
            pixels[i + 2] > b &&
            pixels[i + 2] < 240
          )
            blended++
        }
        return { chartInk, captionInk, untouched, blended }
      }, screenshot)
      Object.assign(results.at(-1), ink)
      assert.deepEqual(errors, [])
    } finally {
      await page.close()
    }
  }
  const [wide, portrait, overflow] = results
  assert.deepEqual(wide.overflow, [])
  assert.deepEqual(wide.labelOverlaps, [])
  assert.deepEqual(portrait.overflow, [])
  assert.ok(portrait.lines.length > wide.lines.length)
  assert.ok(portrait.labelOverlaps.length > 0)
  assert.ok(wide.glyphPaths > 10)
  assert.ok(portrait.glyphPaths > 10)
  assert.ok(overflow.glyphPaths > 0 && overflow.glyphPaths < portrait.glyphPaths)
  assert.deepEqual(overflow.lines, portrait.lines)
  assert.deepEqual(overflow.labelOverlaps, portrait.labelOverlaps)
  assert.equal(overflow.overflow.length, 1)
  assert.equal(overflow.overflow[0].id, 'caption')
  assert.equal(overflow.overflow[0].axis, 'y')
  assert.equal(overflow.overflow[0].needed, portrait.lines.at(-1).y + portrait.lines.at(-1).h)
  assert.equal(overflow.overflow[0].available, 115 - 2 * 12 - 48 - 8)
  for (const panel of results) {
    assert.ok(panel.chartInk > 0, JSON.stringify(panel))
    assert.ok(panel.untouched > 0, JSON.stringify(panel))
    assert.ok(panel.blended > 0, JSON.stringify(panel))
  }
  assert.ok(wide.captionInk > 0)
  assert.ok(portrait.captionInk > 0)
  assert.equal(overflow.captionInk, 0)
  assert.equal(wide.fontDigest, portrait.fontDigest)
} finally {
  await browser.close()
}
