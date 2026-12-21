import assert from 'node:assert/strict'
import { cpSync, mkdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { compileAssembly, loadTheme } from '@framegantry/sdk'
import puppeteer from 'puppeteer-core'

const root = process.cwd()
assert.ok(import.meta.resolve('@framegantry/sdk').includes('/node_modules/@framegantry/sdk/'))
const shipped = join(root, 'node_modules/@framegantry/sdk/examples/scenery')
for (const name of ['layer-effects-vector', 'layer-effects-pixel', 'layer-effects-three']) {
  const target = join(root, 'components/shots', name)
  mkdirSync(target, { recursive: true })
  cpSync(join(shipped, 'components/shots', name), target, { recursive: true })
}
const doc = JSON.parse(readFileSync(join(shipped, 'ordered-layer-effects.json'), 'utf8'))
const { width, height, id } = doc.composition
const themeId = doc.theme.base
const { artifact } = await compileAssembly(doc, {
  root,
  outDir: join(root, 'out/ordered-layer-effects'),
  themeId,
  theme: loadTheme(root, themeId)
})
const browser = await puppeteer.launch({
  executablePath: process.env.FRAMEGANTRY_CONTACT_CHROME,
  args: ['--no-sandbox', '--allow-file-access-from-files', '--use-gl=angle', '--use-angle=gl-egl']
})
try {
  const page = await browser.newPage()
  await page.setViewport({ width, height })
  const errors = []
  page.on('pageerror', (error) => errors.push(String(error)))
  page.on('console', (msg) => {
    if (/draw-failed|shader error|validate_status false/i.test(msg.text())) errors.push(msg.text())
  })
  await page.goto(pathToFileURL(artifact.entry).href)
  assert.equal(
    await page.evaluate(async () => {
      await window.__ready
      return window.__renderSdk.ready.ok
    }),
    true
  )
  const probes = [
    [89, 64],
    [90, 64],
    [114, 64],
    [33, 64],
    [12, 12]
  ]
  async function sample(seconds) {
    await page.evaluate(
      ([name, t]) => {
        window.__timelines[name].time(t)
      },
      [id, seconds]
    )
    const png = Buffer.from(await page.screenshot())
    return page.evaluate(
      async ([base64, points]) => {
        const bytes = Uint8Array.from(atob(base64), (c) => c.charCodeAt(0))
        const image = await createImageBitmap(new Blob([bytes], { type: 'image/png' }))
        const ctx = new OffscreenCanvas(image.width, image.height).getContext('2d')
        ctx.drawImage(image, 0, 0)
        return points.map(([x, y]) => [...ctx.getImageData(x, y, 1, 1).data].slice(0, 3))
      },
      [png.toString('base64'), probes]
    )
  }
  const outputs = {}
  for (const [i, backend] of ['vector', 'raster', 'pixi', 'three'].entries()) {
    const cropFirst = await sample(3 * i + 0.5)
    const blurFirst = await sample(3 * i + 1.5)
    const glow = await sample(3 * i + 2.5)
    outputs[backend] = { cropFirst, blurFirst, glow }
  }
  assert.deepEqual(errors, [], 'SDK page errors during backend transitions')
  console.info(JSON.stringify(outputs))
  for (const [backend, { cropFirst, blurFirst, glow }] of Object.entries(outputs)) {
    const why = backend + ': ' + JSON.stringify({ cropFirst, blurFirst, glow })
    assert.deepEqual(cropFirst[0], cropFirst[4], why)
    assert.deepEqual(blurFirst[0], blurFirst[4], why)
    assert.ok(blurFirst[1][0] > cropFirst[1][0] + 3, why)
    assert.ok(glow[2][1] > glow[4][1] + 3, why)
    assert.deepEqual(glow[3], glow[4], why)
  }
} finally {
  await browser.close()
}
