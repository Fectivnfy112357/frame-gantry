import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import test from 'node:test'
import { homedir } from 'node:os'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import puppeteer from 'puppeteer-core'
import { compileAssembly } from '@framegantry/compiler'
import { loadTheme } from '@framegantry/sdk'
import { findCaptureBrowser } from '../../packages/engine/runtime/src/render-env.ts'

test('真实装配中的折线断开缺失数据，柱图区分负值与缺失', { timeout: 45000 }, async () => {
  const root = process.cwd()
  const doc = {
    assemblyVersion: 'qpa/1.1.0',
    composition: { id: 'scale', width: 320, height: 180, fps: 24, durationFrames: 36, seed: 4 },
    theme: { base: 'dark-grid' },
    components: ['line', 'bar'].map((name) => ({
      path: name,
      stage: 'dom',
      component: { id: 'dataviz.' + name + '-series', version: '1.0.0' },
      slots: { series: [-3, null, 3, 1] }
    }))
  }
  const { artifact } = await compileAssembly(doc, {
    root,
    outDir: resolve('out/scale-page'),
    packagedComponentRoot: join(root, 'components'),
    toolchainRoot: root,
    theme: loadTheme(root, doc.theme.base, root),
    themeId: doc.theme.base
  })
  const executablePath = findCaptureBrowser(process.env, homedir())
  assert.ok(executablePath)
  const browser = await puppeteer.launch({ executablePath, args: ['--no-sandbox', '--allow-file-access-from-files'] })
  try {
    const page = await browser.newPage()
    await page.goto(pathToFileURL(artifact.entry).href)
    const points = await page.evaluate(async () => {
      await window.__ready
      window.__timelines.scale.time(3 / 24)
      const path = document.querySelector('[data-instance="line"] svg path')
      const bar = document.querySelector('[data-instance="bar"]')
      return {
        command: path?.getAttribute('d'),
        styles: [...bar.querySelectorAll('div')].map((node) => [
          node.style.display,
          node.style.bottom,
          node.style.height
        ])
      }
    })
    assert.equal(points.command, 'M0 150 M147 10 L220 57')
    assert.deepEqual(points.styles.filter(([, bottom]) => bottom !== '').slice(0, 3), [
      ['', '0%', '40%'],
      ['none', '40%', '0%'],
      ['', '40%', '40%']
    ])
  } finally {
    await browser.close()
  }
})

test('装配实装字形随画幅换行，溢出有尺寸且裁剪外保持透明', { timeout: 45000 }, async () => {
  const root = process.cwd()
  const project = resolve('out/reflow-project')
  const dir = join(project, 'components/dataviz/typography-probe')
  mkdirSync(join(dir, 'src'), { recursive: true })
  const manifest = JSON.parse(readFileSync('components/dataviz/line-series/manifest.json', 'utf8'))
  const id = 'dataviz.typography-probe'
  Object.assign(manifest, { id, inputs: [] })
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
      const c = new OffscreenCanvas(w, h)

      const ctx = c.getContext('2d')
      const region = layout.regions.find(r => r.id === 'text').box
      ctx.beginPath(); ctx.rect(region.x, region.y, region.w, region.h); ctx.clip()
      ctx.fillStyle = '#f00'; ctx.translate(region.x, region.y)
      for (const { contours, fillRule } of outlines) {
        ctx.beginPath()
        for (const { points } of contours) {
          ctx.moveTo(...points[0])
          for(const p of points.slice(1)) ctx.lineTo(...p)
          ctx.closePath()
        }
        ctx.fill(fillRule)
      }
      // 刻意画一块穿过下边界的图元，确保透明不是因为没有内容触及裁剪区。
      ctx.fillRect(0, region.h - 6, 6, 12)
      globalThis.reflowProbe = {lines:run.lines.length, region, overflow:layout.overflow,
        alpha: [ctx.getImageData(region.x+2, region.y+region.h-2,1,1).data[3],
          ctx.getImageData(region.x+2, region.y+region.h+2,1,1).data[3],
          ctx.getImageData(0,0,1,1).data[3]],
        ink:ctx.getImageData(23, 16, w-40, Math.ceil(region.h)).data.some((v,i)=> i%4===3 && v!==0)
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
        packagedComponentRoot: join(root, 'components'),
        toolchainRoot: root,
        theme: loadTheme(root, doc.theme.base, root),
        themeId: doc.theme.base
      })
      const page = await browser.newPage()
      await page.goto(pathToFileURL(artifact.entry).href)
      result.push(
        await page.evaluate(async () => {
          await window.__ready
          return globalThis.reflowProbe
        })
      )
      await page.close()
    }
    const [wide, tall] = result
    assert.ok(tall.lines > wide.lines)
    assert.equal(wide.overflow.length, 0)
    assert.deepEqual(tall.overflow, [{ id: 'chart', axis: 'y', needed: 135, available: 190 - tall.region.h - 5 }])
    for (const sample of result) {
      assert.deepEqual(sample.alpha, [255, 0, 0])
      assert.equal(sample.ink, true)
    }
  } finally {
    await browser.close()
  }
})
