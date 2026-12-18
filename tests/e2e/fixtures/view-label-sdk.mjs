import assert from 'node:assert/strict'
import { cpSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { compileAssembly, loadTheme } from '@framegantry/sdk'
import puppeteer from 'puppeteer-core'

const root = process.cwd()
const example = join(root, 'node_modules/@framegantry/sdk/examples/scenery')
const project = join(root, 'view-label-study')
for (const component of ['shots/label-subject', 'hud/view-label']) {
  const dir = join(project, 'components', component)
  mkdirSync(dir, { recursive: true })
  cpSync(join(example, 'components', component), dir, { recursive: true })
}
const input = JSON.parse(readFileSync(join(example, 'view-label-study.json'), 'utf8'))
const outDir = join(root, 'out', 'view-label-study')
const { artifact } = await compileAssembly(input, {
  root: project,
  outDir,
  theme: loadTheme(project, input.theme.base),
  themeId: input.theme.base
})
assert.ok(existsSync(artifact.entry))
const browser = await puppeteer.launch({
  executablePath: process.env.FRAMEGANTRY_CONTACT_CHROME,
  protocolTimeout: 18_000,
  args: ['--no-sandbox', '--allow-file-access-from-files', '--use-gl=angle', '--use-angle=gl-egl']
})
try {
  const page = await browser.newPage()
  const errors = []
  page.on('pageerror', (e) => errors.push(String(e)))
  await page.setViewport({ width: input.composition.width, height: input.composition.height })
  await page.goto(pathToFileURL(artifact.entry).href)
  async function frame(index) {
    return page.evaluate(async (index) => {
      await window.__ready
      window.__timelines['view-label-study'].time(index / 24)
      const layer = document.querySelector('[data-instance="view-label"]')
      const line = layer.querySelector('line')
      return {
        text: layer.textContent,
        visible: getComputedStyle(line).display !== 'none',
        from: [Number(line.getAttribute('x1')), Number(line.getAttribute('y1'))]
      }
    }, index)
  }
  const first = await frame(0)
  assert.deepEqual(first, { text: 'Plate A', visible: true, from: [240, 135] })
  const visible = Buffer.from(await page.screenshot())
  for (const index of [9, 18, 29, 35, 42, 51]) {
    assert.deepEqual(await frame(index), { text: '', visible: false, from: [0, 0] })
    if (index === 29) assert.notDeepEqual(Buffer.from(await page.screenshot()), visible)
  }
  assert.deepEqual(await frame(26), first)
  assert.deepEqual(await frame(0), first)
  assert.deepEqual(Buffer.from(await page.screenshot()), visible)
  assert.deepEqual(errors, [])
  writeFileSync(join(outDir, 'visible.png'), visible)
} finally {
  await browser.close()
}
