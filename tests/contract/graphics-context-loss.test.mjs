import assert from 'node:assert/strict'
import { join, resolve } from 'node:path'
import { homedir } from 'node:os'
import { pathToFileURL } from 'node:url'
import test from 'node:test'
import puppeteer from 'puppeteer-core'
import { compileAssembly, loadTheme } from '@framegantry/sdk'
import { PNG } from 'pngjs'
import { assertPageReady } from '../../packages/engine/runtime/src/page-failure.ts'
import { findCaptureBrowser } from '../../packages/engine/runtime/src/render-env.ts'

test('WebGL 在实际绘制中丢失时不登记成功，独立宿主可重绘同一帧', { timeout: 45000 }, async (t) => {
  const root = process.cwd()
  const executablePath = findCaptureBrowser(process.env, homedir())
  assert.ok(executablePath)
  const browser = await puppeteer.launch({
    executablePath,
    args: ['--no-sandbox', '--allow-file-access-from-files', '--use-angle=swiftshader', '--enable-unsafe-swiftshader']
  })
  try {
    for (const [stage, id] of [
      ['three', 'shot.scene-gorge'],
      ['pixi', 'shot.sprite-runner']
    ]) {
      await t.test(stage, async () => {
        const targetFrame = 6
        const doc = {
          assemblyVersion: 'qpa/1.1.0',
          composition: { id: 'context', width: 320, height: 180, fps: 24, durationFrames: 24, seed: 4 },
          theme: { base: 'dark-grid' },
          components: [
            {
              path: 'subject',
              stage,
              component: { id, version: '1.0.0' },
              ...(stage === 'three' ? { solve: { level: 'L1', errorBound: 0.01 } } : {})
            }
          ]
        }
        const { artifact } = await compileAssembly(doc, {
          root,
          outDir: resolve('out', 'context-loss-' + stage),
          packagedComponentRoot: join(root, 'components'),
          toolchainRoot: root,
          theme: loadTheme(root, doc.theme.base, root),
          themeId: doc.theme.base
        })
        const url = pathToFileURL(artifact.entry).href
        const open = async () => {
          const page = await browser.newPage()
          await page.setViewport({ width: 320, height: 180 })
          return page
        }
        const sample = async () => {
          const page = await open()
          try {
            await page.goto(url)
            await page.evaluate(async (frame) => {
              await window.__ready
              window.__timelines.context.time(frame / 24)
            }, targetFrame)
            return await page.screenshot()
          } finally {
            await page.close()
          }
        }
        const reference = await sample()
        const decoded = PNG.sync.read(Buffer.from(reference))
        assert.ok(
          decoded.data.some((value, index) => index >= 4 && index % 4 !== 3 && value !== decoded.data[index % 4]),
          stage + ': healthy reference must not be a uniform blank image'
        )
        const page = await open()
        const failures = []
        page.on('console', (message) => {
          const prefix = '__renderSdk:draw-failed '
          if (message.text().startsWith(prefix)) failures.push(message.text())
        })
        await page.evaluateOnNewDocument(() => {
          const instrumented = new WeakSet()
          const original = HTMLCanvasElement.prototype.getContext
          HTMLCanvasElement.prototype.getContext = function (kind, ...args) {
            const gl = original.call(this, kind, ...args)
            if (
              gl &&
              (kind === 'webgl' || kind === 'webgl2' || kind === 'experimental-webgl') &&
              !instrumented.has(gl)
            ) {
              instrumented.add(gl)
              for (const key of ['drawArrays', 'drawElements', 'drawArraysInstanced', 'drawElementsInstanced']) {
                const draw = gl[key]
                if (!draw) continue
                gl[key] = (...params) => {
                  const result = draw.apply(gl, params)
                  if (window.loseOnDraw && !window.actualLoss) {
                    const ext = gl.getExtension('WEBGL_lose_context')
                    if (ext) ext.loseContext()
                    window.actualLoss = { method: key, lost: gl.isContextLost(), extension: Boolean(ext) }
                  }
                  return result
                }
              }
            }
            return gl
          }
        })
        let result
        try {
          await page.goto(url)
          result = await page.evaluate(async (frame) => {
            await window.__ready
            const before = window.__renderSdk.renderCounts.subject
            window.loseOnDraw = true
            let error = null
            try {
              window.__timelines.context.time(frame / 24)
            } catch (e) {
              error = { code: e.code, message: e.message }
            }
            return { loss: window.actualLoss, before, after: window.__renderSdk.renderCounts.subject, error }
          }, targetFrame)
        } finally {
          await page.close()
        }
        assert.ok(result.loss?.extension && result.loss?.lost, stage + ': real WebGL extension must lose the context')
        assert.ok(result.before > 0, stage + ': first healthy draw')
        assert.equal(result.after, result.before, stage + ': lost draw must not increment successful render count')
        assert.equal(result.error?.code, 'E_GRAPHICS_CONTEXT_LOST')
        assert.match(result.error.message, /subject/)
        assert.deepEqual(
          failures.map((line) => {
            const { instance, frame, code } = JSON.parse(line.slice('__renderSdk:draw-failed '.length))
            return { instance, frame, code }
          }),
          [{ instance: 'subject', frame: targetFrame, code: 'E_GRAPHICS_CONTEXT_LOST' }]
        )
        assert.throws(
          () => assertPageReady(failures.map((line) => '[Browser:ERROR] ' + line).join('\n'), 'context-loss.log'),
          (e) => e.code === 'E_COMPONENT_DRAW' && e.cause.code === 'E_GRAPHICS_CONTEXT_LOST'
        )
        assert.deepEqual(await sample(), reference, stage + ': fresh host reproduces healthy frame')
      })
    }
  } finally {
    await browser.close()
  }
})
