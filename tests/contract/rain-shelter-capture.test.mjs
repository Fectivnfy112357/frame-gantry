import test from 'node:test'
import assert from 'node:assert/strict'
import { join, resolve } from 'node:path'
import { homedir } from 'node:os'
import { pathToFileURL } from 'node:url'
import { mkdtempSync, mkdirSync } from 'node:fs'
import puppeteer from 'puppeteer-core'
import { compileAssembly, loadTheme } from '@framegantry/sdk'
import { PNG } from 'pngjs'
import { findCaptureBrowser } from '../../packages/engine/runtime/src/render-env.ts'

test('真实雨棚组件的材质从世界覆盖读取干湿，冷启动和反序跳帧一致', { timeout: 45000 }, async () => {
  const root = process.cwd()
  mkdirSync('out', { recursive: true })
  const outDir = mkdtempSync(resolve('out/rain-shelter-'))
  const doc = {
    assemblyVersion: 'qpa/1.1.0',
    composition: { id: 'rain', width: 320, height: 180, fps: 24, durationFrames: 24, seed: 8 },
    theme: { base: 'dark-grid' },
    components: [
      {
        path: 'yard',
        stage: 'three',
        component: { id: 'shot.rain-shelter', version: '1.0.0' }
      }
    ]
  }
  const { artifact } = await compileAssembly(doc, {
    root,
    outDir,
    packagedComponentRoot: join(root, 'components'),
    toolchainRoot: root,
    theme: loadTheme(root, doc.theme.base, root),
    themeId: doc.theme.base
  })
  const executablePath = findCaptureBrowser(process.env, homedir())
  assert.ok(executablePath)
  const browser = await puppeteer.launch({
    executablePath,
    args: ['--no-sandbox', '--allow-file-access-from-files', '--use-angle=swiftshader', '--enable-unsafe-swiftshader']
  })
  try {
    const open = async () => {
      const page = await browser.newPage()
      await page.setViewport({ width: 320, height: 180 })
      await page.goto(pathToFileURL(artifact.entry).href)
      await page.evaluate(() =>
        Promise.race([window.__ready, new Promise((_, rej) => setTimeout(() => rej(new Error('not ready')), 5000))])
      )
      return page
    }
    const sample = async (page, frame) => {
      await page.evaluate((f) => {
        window.__timelines.rain.time(f / 24)
      }, frame)
      return Buffer.from(await page.screenshot())
    }
    const warm = await open()
    const before = await sample(warm, 5)
    const active = await sample(warm, 6)
    const after = await sample(warm, 18)
    const point = (png, x, y) => [...png.data.subarray((y * 320 + x) * 4, (y * 320 + x) * 4 + 4)]
    const dry = PNG.sync.read(before),
      wet = PNG.sync.read(active)
    // Independently projected interior samples: wet unsheltered, under shelter,
    // outside rainfall, and the opposite Z edge (asymmetric in the layout).
    const delta = (a, b, x, y) => Math.max(...point(a, x, y).map((v, i) => Math.abs(v - point(b, x, y)[i])))
    const expired = PNG.sync.read(after)
    assert.ok(delta(dry, wet, 160, 90) > 20)
    assert.ok(delta(dry, wet, 120, 90) < 8)
    assert.ok(delta(dry, wet, 220, 90) < 8)
    assert.ok(delta(dry, wet, 160, 40) > 20)
    assert.ok(delta(dry, wet, 160, 140) < 8)
    assert.ok(delta(dry, expired, 160, 90) < 8)
    assert.equal(Buffer.compare(await sample(warm, 6), active), 0, 'reverse seek')
    const cold = await open()
    assert.equal(Buffer.compare(await sample(cold, 6), active), 0, 'cold replacement')
  } finally {
    await browser.close()
  }
})
