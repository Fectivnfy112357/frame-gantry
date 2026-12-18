import test from 'node:test'
import assert from 'node:assert/strict'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { homedir } from 'node:os'
import puppeteer from 'puppeteer-core'
import { PNG } from 'pngjs'
import { compileAssembly } from '@framegantry/compiler'
import { loadTheme } from '@framegantry/sdk'
import { rootSampleSchema } from '@framegantry/schema'
import { readExposurePage } from '../../packages/engine/compiler/src/exposure-page.ts'
import { findCaptureBrowser } from '../../packages/engine/runtime/src/render-env.ts'

for (const [id, solve] of [
  ['shot.scene-gorge', { level: 'L1', errorBound: 0.01 }],
  ['shot.game-race', { level: 'L2', budgetMs: 16 }]
]) {
  test(id + ' 正式装配按求解结果绘制，替换交付位置改变同帧像素，错误等级阻止首帧', async () => {
    const root = process.cwd()
    const browser = await puppeteer.launch({
      executablePath: findCaptureBrowser(process.env, homedir()),
      args: [
        '--no-sandbox',
        '--enable-unsafe-swiftshader',
        '--use-gl=angle',
        '--use-angle=swiftshader',
        '--allow-file-access-from-files'
      ]
    })
    try {
      const page = await browser.newPage()
      const records = []
      const prefix = '__renderSdk:domain-prepare '
      page.on('console', (message) => {
        if (message.text().startsWith(prefix)) records.push(JSON.parse(message.text().slice(prefix.length)))
      })
      await page.setViewport({ width: 480, height: 270 })
      // 仅拦截交给组件的数值，时钟、场景资产及求解器保持不动。
      await page.evaluateOnNewDocument(() => {
        let api
        Object.defineProperty(window, '__renderSdkDomainMount', {
          get: () => api,
          set(module) {
            api = {
              createDomainMount(requirements) {
                const mount = module.createDomainMount(requirements)
                const forInstance = mount.forInstance
                mount.forInstance = (path) => {
                  const port = forInstance(path)
                  return {
                    ...port,
                    add(node, consume) {
                      const shifted =
                        node.execution.level === 'L1'
                          ? {
                              ...node,
                              inputVersion: node.inputVersion + ':new-camera-offset',
                              execution: {
                                ...node.execution,
                                query(...args) {
                                  const value = node.execution.query(...args)
                                  return { ...value, position: [value.position[0] + 4, ...value.position.slice(1)] }
                                }
                              }
                            }
                          : null
                      if (shifted) window.reviseFixture = () => port.revise([shifted])
                      port.add(shifted && window.coldCameraOffset ? shifted : node, (value) => {
                        if (!node.internal) {
                          window.observed = structuredClone(value)
                          if (window.shiftResult) (value.root ?? value).position[0] += 4
                        }
                        consume(value)
                      })
                    }
                  }
                }
                return mount
              }
            }
          }
        })
      })
      for (const request of [{ level: 'L0' }, solve]) {
        const doc = {
          assemblyVersion: 'qpa/1.1.0',
          composition: { id: 'motion', fps: 24, width: 480, height: 270, durationFrames: 48, seed: 7 },
          theme: { base: 'dark-grid' },
          components: [{ path: 'subject', stage: 'three', component: { id, version: '1.0.0' }, solve: request }]
        }
        const result = await compileAssembly(doc, {
          root: resolve('out'),
          outDir: resolve('out', id + request.level),
          packagedComponentRoot: join(root, 'components'),
          toolchainRoot: root,
          theme: loadTheme(root, doc.theme.base, root),
          themeId: doc.theme.base,
          subframe: request.level === 'L2'
        })
        await page.goto(pathToFileURL(result.artifact.entry).href)
        const error = await page.evaluate(async () => {
          try {
            await window.__ready
            return ''
          } catch (e) {
            return String(e)
          }
        })
        if (request.level === 'L0') {
          assert.match(error, /E_DOMAIN_OUTPUT.*subject.*L0/)
          assert.equal(await page.evaluate(() => window.__renderSdk.drawCounts.subject ?? 0), 0)
          continue
        }
        assert.equal(error, '')
        const frame = async (shift) => {
          await page.evaluate((flag) => {
            window.shiftResult = flag
            window.__timelines.motion.time(0)
            window.__timelines.motion.time(1)
          }, shift)
          return PNG.sync.read(Buffer.from(await page.screenshot())).data
        }
        const original = await frame(false)
        const sample = await page.evaluate(() => window.observed)
        if (solve.level === 'L2') {
          const root = rootSampleSchema.parse(sample.root)
          assert.equal(root.seconds, 1)
          assert.equal(records.length, 1)
          assert.equal(records[0].tableBytes, 48 * ((4 * 6 + 3 + 5 + 6) * 4 + 1))
          assert.equal(records[0].tableBytes, sample.bytes)
          assert.equal(records[0].budgetMs, solve.budgetMs)
          assert.ok(records[0].elapsedMs >= 0 && records[0].elapsedMs <= solve.budgetMs)
          console.info('vehicle bake', records[0])
          assert.ok(Math.hypot(...root.worldVelocity) > 1)
        } else assert.equal(sample.position.length, 3)
        const altered = await frame(true)
        assert.ok(!original.equals(altered))
        assert.ok(original.equals(await frame(false)))
        if (solve.level === 'L1') {
          await page.evaluate(() => window.reviseFixture())
          const updated = await frame(false)
          assert.ok(!original.equals(updated), 'revised input changes the actual camera output')
          await page.evaluateOnNewDocument(() => {
            window.coldCameraOffset = true
          })
          await page.goto(pathToFileURL(result.artifact.entry).href)
          await page.evaluate(() => window.__ready)
          assert.ok(updated.equals(await frame(false)), 'same-page revision matches a cold page with the revised input')
        }
        if (solve.level === 'L2') {
          const exposure = readExposurePage(result.artifact)
          assert.ok(exposure)
          await page.goto(pathToFileURL(exposure).href)
          const refusal = await page.evaluate(async () => {
            await window.__ready
            const before = window.__renderSdk.drawCounts.subject
            const seconds = 1.5 / 24
            try {
              window.__timelines.motion.time(seconds)
            } catch (error) {
              return {
                before,
                after: window.__renderSdk.drawCounts.subject,
                name: error.name,
                reason: error.reason,
                detail: error.detail
              }
            }
          })
          assert.ok(refusal, '取不到整帧表时不得悄悄出帧')
          assert.equal(refusal.after, refusal.before)
          assert.equal(refusal.name, 'RefuseError')
          assert.equal(refusal.reason, 'E_DOMAIN_L2_SUBFRAME')
          assert.match(refusal.detail.what, /subject/)
          assert.match(refusal.detail.what, /0\.0625/)
          assert.ok(refusal.detail.why)
          assert.ok(refusal.detail.alternatives.length > 0)
        }
      }
    } finally {
      await browser.close()
    }
  })
}
