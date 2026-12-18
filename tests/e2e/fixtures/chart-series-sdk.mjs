import assert from 'node:assert/strict'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { compileAssembly, loadTheme } from '@framegantry/sdk'
import puppeteer from 'puppeteer-core'

const root = process.cwd()
const themeId = 'dark-grid'
const width = 123
const height = 234
const rect = { x: 13, y: 11, w: 91, h: 91 }
const { artifact } = await compileAssembly(
  {
    assemblyVersion: 'qpa/1.1.0',
    theme: { base: themeId },
    composition: { id: 'extreme-charts', width, height, fps: 24, durationFrames: 36, seed: 7 },
    components: ['line', 'bar'].map((name) => ({
      path: name,
      stage: 'dom',
      component: { id: 'dataviz.' + name + '-series', version: '1.0.0' },
      rect: { ...rect, y: name === 'line' ? rect.y : 120 },
      slots: { series: [-Number.MAX_VALUE, null, 0, Number.MAX_VALUE] }
    }))
  },
  { root, theme: loadTheme(root, themeId), themeId, outDir: join(root, 'out', 'chart-series') }
)
const browser = await puppeteer.launch({
  executablePath: process.env.FRAMEGANTRY_CONTACT_CHROME,
  protocolTimeout: 18_000,
  args: ['--no-sandbox', '--allow-file-access-from-files', '--disable-gpu']
})
try {
  const page = await browser.newPage()
  await page.setViewport({ width, height })
  const errors = []
  page.on('pageerror', (error) => errors.push(String(error)))
  await page.goto(pathToFileURL(artifact.entry).href)
  const sampled = await page.evaluate(async () => {
    await window.__ready
    const timeline = window.__timelines['extreme-charts']
    const line = document.querySelector('[data-instance="line"] svg')
    const bar = document.querySelector('[data-instance="bar"]')
    const path = line.querySelector('path')
    timeline.time(3 / 24)
    const command = path.getAttribute('d')
    const svgBounds = line.getBoundingClientRect()
    const bars = [...bar.querySelectorAll('div')]
      .filter((node) => node.style.height.endsWith('px'))
      .slice(-4)
      .map((node) => ({
        visible: getComputedStyle(node).display !== 'none',
        top: parseFloat(node.style.top),
        height: parseFloat(node.style.height)
      }))
    timeline.time(0)
    const before = path.getAttribute('d')
    timeline.time(3 / 24)
    return { command, before, replay: path.getAttribute('d'), bars, width: svgBounds.width, height: svgBounds.height }
  })
  assert.deepEqual(errors, [])
  assert.equal(sampled.width, rect.w)
  assert.equal(sampled.height, rect.h)
  const points = [...sampled.command.matchAll(/([ML])([^ ]+) ([^ ]+)/g)].map(([, op, x, y]) => [
    op,
    Number(x),
    Number(y)
  ])
  assert.deepEqual(
    points.map(([op]) => op),
    ['M', 'M', 'L']
  )
  assert.ok(points.every(([, x, y]) => x > 0 && x < rect.w && y > 0 && y < rect.h))
  assert.notEqual(sampled.before, sampled.command)
  assert.equal(sampled.replay, sampled.command)
  assert.equal(sampled.bars[1].visible, false)
  assert.equal(sampled.bars[2].visible, true)
  assert.equal(sampled.bars[2].height, 0)
  assert.ok(Math.abs(sampled.bars[0].top - points[1][2]) < 1e-3)
  assert.ok(Math.abs(sampled.bars[3].top - points[2][2]) < 1e-3)
  const out = join(root, 'out', 'chart-series')
  mkdirSync(out, { recursive: true })
  writeFileSync(join(out, 'chart-series.png'), await page.screenshot())
} finally {
  await browser.close()
}
