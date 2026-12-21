import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync } from 'node:fs'
import { homedir } from 'node:os'
import { resolve } from 'node:path'
import test from 'node:test'
import { pathToFileURL } from 'node:url'
import puppeteer from 'puppeteer-core'
import { PNG } from 'pngjs'
import { compileAssembly } from '@framegantry/compiler'
import { engineComponentRoot, fixtureTheme } from '../helpers/engine-fixtures.ts'
import { findCaptureBrowser } from '../../packages/engine/runtime/src/render-env.ts'

test('真实 Three 亚帧提供逐像素不透明证明，混合与失效拒绝', { timeout: 45000 }, async () => {
  const root = process.cwd()
  mkdirSync(resolve('out'), { recursive: true })
  const base = mkdtempSync(resolve('out', 'graphics-opaque-exposure-'))
  const executablePath = findCaptureBrowser(process.env, homedir())
  assert.ok(executablePath)
  const doc = {
    assemblyVersion: 'qpa/1.1.0',
    composition: { id: 'fence', width: 320, height: 180, fps: 24, durationFrames: 24, seed: 4 },
    theme: { base: 'light-editorial' },
    components: [
      {
        path: 'subject',
        stage: 'three',
        component: { id: 'shot.render-probe', version: '1.0.0' }
      }
    ]
  }
  const { artifact } = await compileAssembly(doc, {
    root,
    outDir: base,
    subframe: true,
    packagedComponentRoot: engineComponentRoot,
    toolchainRoot: root,
    theme: fixtureTheme(doc.theme.base),
    themeId: doc.theme.base
  })
  const browser = await puppeteer.launch({
    executablePath,
    args: ['--no-sandbox', '--allow-file-access-from-files', '--use-angle=swiftshader', '--enable-unsafe-swiftshader']
  })
  try {
    const url = pathToFileURL(artifact.exposurePage).href
    async function open(mode) {
      const page = await browser.newPage()
      await page.setViewport({ width: 320, height: 180 })
      await page.evaluateOnNewDocument((mode) => {
        let module
        Object.defineProperty(window, '__renderSdkThreeAdapter', {
          get: () => module,
          set(source) {
            module = {
              installThreeRuntime(win) {
                const runtime = source.installThreeRuntime(win)
                return {
                  create(el, config, track) {
                    const api = runtime.create(
                      el,
                      { ...config, ...(mode === 'alpha' ? { captureAlpha: true } : {}) },
                      track
                    )
                    return {
                      ...api,
                      render(localFrame, absoluteFrame, fps) {
                        if (mode === 'blend') {
                          api.scene.traverse((object) => {
                            if (object.isMesh && object.material && !Array.isArray(object.material)) {
                              object.material.transparent = true
                              object.material.opacity = 0.5
                            }
                          })
                        }
                        window.actualOpaqueFrame = absoluteFrame
                        window.opaqueWitness = api.renderOpaqueExposure(localFrame, absoluteFrame, fps)
                      }
                    }
                  }
                }
              }
            }
          }
        })
      }, mode)
      await page.goto(url)
      await page.evaluate(() => window.__ready)
      return page
    }

    const positive = await open('opaque')
    const frame = await positive.evaluate(() => {
      const before = window.__renderSdk.renderCounts.subject
      window.__timelines.fence.time(6.5 / 24)
      const proof = window.opaqueWitness
      if (!proof) throw new Error('expected stock opaque Three receipt')
      const rgba = Array.from(proof.readRgba8())
      const owned = proof.canvas === document.querySelector('canvas[data-instance="subject"]')
      const count = window.__renderSdk.renderCounts.subject - before
      window.oldOpaqueWitness = proof
      return { rgba, width: proof.width, height: proof.height, owned, count, absolute: window.actualOpaqueFrame }
    })
    assert.equal(frame.count, 1)
    assert.ok(Math.abs(frame.absolute - 6.5) < 1e-5)
    assert.equal(frame.owned, true)
    assert.deepEqual([frame.width, frame.height], [320, 180])
    const browserPixels = PNG.sync.read(Buffer.from(await positive.screenshot()))
    assert.deepEqual(Buffer.from(frame.rgba), browserPixels.data)
    const invalid = await positive.evaluate(() => {
      window.__timelines.fence.time(7.5 / 24)
      const probe = (receipt) => {
        try {
          receipt.readRgba8()
          return null
        } catch (error) {
          return String(error.message)
        }
      }
      const stale = probe(window.oldOpaqueWitness)
      const current = window.opaqueWitness
      if (!current) throw new Error('expected new receipt')
      const gl = current.canvas.getContext('webgl2')
      // The canvas is alpha-enabled in pinned Three. A lost coverage claim
      // after draw must fail direct alpha validation, not become a CSS screenshot.
      gl.clearColor(0, 0, 0, 0)
      gl.clear(gl.COLOR_BUFFER_BIT)
      const coverage = probe(current)
      gl.getExtension('WEBGL_lose_context').loseContext()
      return { stale, coverage, lost: probe(current), observedLoss: gl.isContextLost() }
    })
    assert.match(invalid.stale, /E_EXPOSURE_LAYER_ORDER/)
    assert.equal(invalid.observedLoss, true)
    assert.match(invalid.coverage, /opaque Three coverage failed/)
    assert.match(invalid.lost, /E_GRAPHICS_CONTEXT_LOST/)
    await positive.close()

    for (const mode of ['alpha', 'blend']) {
      const page = await open(mode)
      try {
        const result = await page.evaluate(() => {
          const before = window.__renderSdk.renderCounts.subject
          window.__timelines.fence.time(6.5 / 24)
          const canvas = document.querySelector('canvas[data-instance="subject"]')
          return {
            refused: window.opaqueWitness === undefined,
            draws: window.__renderSdk.renderCounts.subject - before,
            alpha: canvas.getContext('webgl2').getContextAttributes().alpha
          }
        })
        assert.deepEqual(result, { refused: true, draws: 1, alpha: true }, mode)
      } finally {
        await page.close()
      }
    }
  } finally {
    await browser.close()
  }
})
