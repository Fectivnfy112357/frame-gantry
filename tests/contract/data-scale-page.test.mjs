import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import test from 'node:test'
import { homedir } from 'node:os'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import puppeteer from 'puppeteer-core'
import { PNG } from 'pngjs'
import { compileAssembly } from '@framegantry/compiler'
import { engineComponentRoot, fixtureTheme, fixtureManifest } from '../helpers/engine-fixtures.ts'
import { findCaptureBrowser } from '../../packages/engine/runtime/src/render-env.ts'

test('装配实装字形随画幅换行，保留字孔和正常舞台的裁剪边界', { timeout: 45000 }, async () => {
  const root = process.cwd()
  const project = resolve('out/reflow-project')
  const dir = join(project, 'components/dataviz/typography-probe')
  mkdirSync(join(dir, 'src'), { recursive: true })
  const id = 'dataviz.typography-probe'
  const manifest = fixtureManifest(id, 'dom', ['color.accent'])
  writeFileSync(join(dir, 'manifest.json'), JSON.stringify(manifest))
  const font = readFileSync('tests/fixtures/fonts/typography-regular.ttf')
  const digest = createHash('sha256').update(font).digest('hex')
  writeFileSync(
    join(dir, 'src/index.ts'),
    `export default {
    mount(el, o) {
      const w = o.composition.width, h = o.composition.height
      const { run, outlines } = o.authoring.solve.typography({
        font: { id: 'test-font', digest: '${digest}', data: Uint8Array.from(atob('${font.toString('base64')}'), (c) => c.charCodeAt(0)) },
        text: 'O A fi O A fi O A fi O A fi O A fi O A fi O A fi O A fi',
        maxAdvance: w - 32 - (w >= h ? 47 : 0), fontSize: 20, contourTolerance: 0.1
      })
      const layout = o.authoring.solve.layout({
        container: { x: 0, y: 0, w, h }, margin: 16, gap: 5,
        items: [
          { id: 'text', align: 'start', inset: 0, priority: 1, w: Math.max(...run.lines.map(l => l.box.w)), h: run.lines.reduce((n,l) => n+l.box.h,0) },
          { id: 'chart', align: 'start', inset: 0, priority: 0, w: 42, h: 135 }
        ]
      })
      const region = layout.regions.find(r => r.id === 'text').box
      const fill = { kind: 'solid', token: 'color.accent' }
      const atoms = outlines.filter(glyph => glyph.contours.length).map(({ contours, fillRule }) => ({
        kind: 'path', closed: true, fill, fillRule,
        contours: contours.map(({ points }) => points.map(([x, y]) => [x + region.x, y + region.y]))
      }))
      // Submit geometry to the normal mounted vector renderer. The marker
      // intentionally covers both sides of the solved lower clip boundary.
      const markerX = region.x + region.w - 8, markerY = region.y + region.h
      atoms.push({ kind: 'path', closed: true, fill, contours: [[
        [markerX, markerY - 6], [markerX + 6, markerY - 6],
        [markerX + 6, markerY + 6], [markerX, markerY + 6]
      ]] })
      o.dom.vectorLayer({ width: w, height: h, clip: [region.x, region.y, region.w, region.h], atoms })
      const [first] = outlines
      const outside = first.contours.find(c => c.orientation === 1).points
      const inside = first.contours.find(c => c.orientation === -1).points
      const minX = ring => Math.min(...ring.map(([x]) => x))
      const maxX = ring => Math.max(...ring.map(([x]) => x))
      const minY = ring => Math.min(...ring.map(([, y]) => y))
      const maxY = ring => Math.max(...ring.map(([, y]) => y))
      const cy = (minY(inside) + maxY(inside)) / 2
      globalThis.reflowProbe = {
        lines: run.lines.length, region, overflow: layout.overflow,
        hole: [region.x + (minX(inside) + maxX(inside)) / 2, region.y + cy],
        ink: [region.x + (minX(outside) + minX(inside)) / 2, region.y + cy],
        markerIn: [markerX + 2, markerY - 2],
        markerOut: [markerX + 2, markerY + 2]
      }
    }, drawAt() {}
  }`
  )
  const executablePath = findCaptureBrowser(process.env, homedir())
  assert.ok(executablePath)
  const browser = await puppeteer.launch({ executablePath, args: ['--no-sandbox', '--allow-file-access-from-files'] })
  try {
    const result = []
    for (const [width, height] of [
      [360, 180],
      [132, 222]
    ]) {
      const doc = {
        assemblyVersion: 'qpa/1.1.0',
        composition: { id: 'story', width, height, fps: 24, durationFrames: 36, seed: 4 },
        theme: { base: 'dark-grid' },
        components: [{ path: 'copy', stage: 'dom', component: { id, version: '1.0.0' } }]
      }
      const { artifact } = await compileAssembly(doc, {
        root: project,
        outDir: resolve('out/reflow-' + width),
        packagedComponentRoot: engineComponentRoot,
        toolchainRoot: root,
        theme: fixtureTheme(doc.theme.base),
        themeId: doc.theme.base
      })
      const page = await browser.newPage()
      await page.setViewport({ width, height, deviceScaleFactor: 1 })
      await page.goto(pathToFileURL(artifact.entry).href)
      const geometry = await page.evaluate(async () => {
        await window.__ready
        return globalThis.reflowProbe
      })
      const pixels = PNG.sync.read(Buffer.from(await page.screenshot()))
      const pixel = ([x, y]) => {
        const offset = (Math.floor(y) * pixels.width + Math.floor(x)) * 4
        return Array.from(pixels.data.subarray(offset, offset + 4))
      }
      const background = pixel([0, 0])
      const ink = pixel(geometry.ink)
      assert.notDeepEqual(ink, background, 'visible glyph stroke must differ from the stage background')
      assert.deepEqual(pixel(geometry.hole), background, 'the real shaped counter must remain unfilled')
      assert.notDeepEqual(pixel(geometry.markerIn), background, 'the marker reaches the inside of the layout clip')
      assert.deepEqual(pixel(geometry.markerOut), background, 'normal stage clips only the portion past the layout box')
      result.push(geometry)
      await page.close()
    }
    const [wide, tall] = result
    assert.ok(tall.lines > wide.lines)
    assert.equal(wide.overflow.length, 0)
    assert.deepEqual(tall.overflow, [{ id: 'chart', axis: 'y', needed: 135, available: 190 - tall.region.h - 5 }])
  } finally {
    await browser.close()
  }
})
