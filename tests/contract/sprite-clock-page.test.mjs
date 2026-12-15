import assert from 'node:assert/strict'
import { join, resolve } from 'node:path'
import { homedir } from 'node:os'
import { pathToFileURL } from 'node:url'
import test from 'node:test'
import puppeteer from 'puppeteer-core'
import { compileAssembly } from '@framegantry/compiler'
import { loadTheme } from '@framegantry/sdk'
import { decodePng } from '@framegantry/raster'
import { findCaptureBrowser } from '../../packages/engine/runtime/src/render-env.ts'

test('精灵与粒子使用同一局部帧源，精灵跨格不串色且倒序定位复现画面', { timeout: 45000 }, async () => {
  const root = process.cwd()
  const executablePath = findCaptureBrowser(process.env, homedir())
  assert.ok(executablePath)
  const browser = await puppeteer.launch({
    executablePath,
    args: ['--no-sandbox', '--allow-file-access-from-files', '--use-gl=angle', '--use-angle=gl-egl']
  })
  try {
    for (const name of ['sprite-runner', 'particle-storm']) {
      const doc = {
        assemblyVersion: 'qpa/1.1.0',
        composition: { id: 'game', width: 320, height: 180, fps: 24, durationFrames: 36, seed: 4 },
        theme: { base: 'dark-grid' },
        components: [
          {
            path: 'layer',
            startFrame: 7,
            durationFrames: 24,
            stage: 'pixi',
            component: { id: 'shot.' + name, version: '1.0.0' }
          }
        ]
      }
      const { artifact } = await compileAssembly(doc, {
        root,
        outDir: resolve('out/seek-' + name),
        packagedComponentRoot: join(root, 'components'),
        toolchainRoot: root,
        theme: loadTheme(root, doc.theme.base, root),
        themeId: doc.theme.base
      })
      const page = await browser.newPage()
      await page.setViewport({ width: 320, height: 180 })
      await page.goto(pathToFileURL(artifact.entry).href)
      const frames = []
      for (const n of [0, 2, 5, 6, 2]) {
        await page.evaluate(async (frame) => {
          await window.__ready
          window.__timelines.game.time(frame / 24)
        }, n + 7)
        frames.push(decodePng(await page.screenshot()))
      }
      const [first, moved, other, wrapped, sought] = frames
      assert.deepEqual(moved.data, sought.data)
      assert.notDeepEqual(first.data, moved.data)
      if (name === 'sprite-runner') {
        const pixel = (image, x, y) =>
          Array.from(image.data.slice((y * image.width + x) * 4, (y * image.width + x) * 4 + 4))
        assert.notDeepEqual(pixel(moved, 145, 70), pixel(first, 145, 70))
        assert.deepEqual(pixel(moved, 150, 70), pixel(first, 150, 70))
        assert.notDeepEqual(pixel(moved, 140, 70), pixel(other, 152, 70))
        assert.deepEqual(pixel(moved, 140, 70), pixel(wrapped, 156, 70))
      }
      await page.close()
    }
  } finally {
    await browser.close()
  }
})
