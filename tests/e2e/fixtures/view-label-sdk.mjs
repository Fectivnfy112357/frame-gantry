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
  async function frame(index, path = 'view-label') {
    return page.evaluate(
      async ({ index, path }) => {
        await window.__ready
        window.__timelines['view-label-study'].time(index / 24)
        const layer = [...document.querySelectorAll('[data-instance]')].find((el) => el.dataset.instance === path)
        const line = layer.querySelector('line')
        return {
          text: layer.textContent,
          visible: getComputedStyle(line).display !== 'none',
          from: [Number(line.getAttribute('x1')), Number(line.getAttribute('y1'))]
        }
      },
      { index, path }
    )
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
  const invisible = { text: '', visible: false, from: [0, 0] }
  const [subject, hud] = input.components
  const secondView = { ...subject, path: 'other-view', startFrame: 4 }
  const showEdge = { ...hud, slots: { ...hud.slots, offscreen: 'edge' } }
  const otherHud = {
    ...showEdge,
    path: 'other-hud',
    slots: { label: 'Plate B', view: 'other-view', offscreen: 'hide' },
    resultRefs: { anchor: { ...hud.resultRefs.anchor, instancePath: 'other-view' } }
  }
  const mismatch = { ...showEdge, path: 'wrong-view', slots: { label: 'Wrong', view: 'other-view' } }
  for (const [i, subjects] of [
    [subject, secondView],
    [secondView, subject]
  ].entries()) {
    const { artifact: dual } = await compileAssembly(
      { ...input, components: [...subjects, showEdge, otherHud, mismatch] },
      {
        root: project,
        outDir: join(outDir, 'dual-' + i),
        theme: loadTheme(project, input.theme.base),
        themeId: input.theme.base
      }
    )
    await page.goto(pathToFileURL(dual.entry).href)
    assert.deepEqual(await frame(9), invisible, 'selected view is occluded despite the other view being clear')
    assert.deepEqual(await frame(9, 'other-hud'), { ...first, text: 'Plate B' })
    assert.deepEqual(await frame(9, 'wrong-view'), invisible)
    assert.deepEqual(await frame(44), { ...first, from: [10, 135] }, 'rear-left edge does not flip')
    assert.deepEqual(await frame(46), { ...first, from: [470, 135] }, 'rear-right edge does not flip')
    assert.deepEqual(await frame(42), invisible, 'rear-axis has no edge direction')
    assert.deepEqual(await frame(49), invisible, 'other active view cannot supply the missing selected view')
    assert.deepEqual(await frame(0), first)
  }
  assert.deepEqual(errors, [])
  writeFileSync(join(outDir, 'visible.png'), visible)
} finally {
  await browser.close()
}
