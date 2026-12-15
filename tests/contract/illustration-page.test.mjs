import assert from 'node:assert/strict'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { homedir } from 'node:os'
import { pathToFileURL } from 'node:url'
import test from 'node:test'
import puppeteer from 'puppeteer-core'
import { compileAssembly } from '@framegantry/compiler'
import { illustrate, loadTheme } from '@framegantry/sdk'
import { decodePng } from '@framegantry/raster'
import { findCaptureBrowser } from '../../packages/engine/runtime/src/render-env.ts'

test('已编译的雨景与无 Three 静帧在装配纹理入口逐像素相等', { timeout: 45000 }, async () => {
  const root = process.cwd()
  const project = resolve('out/figure-page-input')
  const dir = join(project, 'components/atoms/figure-probe')
  mkdirSync(join(dir, 'src'), { recursive: true })
  const id = 'atom.figure-probe'
  const manifest = JSON.parse(readFileSync('components/atoms/grain-scan/manifest.json', 'utf8'))
  Object.assign(manifest, { id, inputs: [] })
  writeFileSync(join(dir, 'manifest.json'), JSON.stringify(manifest))
  const variants = [
    { subject: 'figure', prop: 'umbrella', pose: 'rest', width: 128, height: 176, setting: 'rain' },
    { subject: 'figure', prop: 'none', pose: 'rest', width: 128, height: 176, setting: 'transparent' }
  ]
  writeFileSync(
    join(dir, 'src/index.ts'),
    `export default {
      mount(_, opts) {
        const variant = ${JSON.stringify(variants)}[Number(opts.instancePath === 'isolate')];
        opts.authoring.solve.illustrate({
          texture(size) {
            const texture = opts.pixi.texture(size)
            return { commit(image) {
              (globalThis.figureTextures ??= {})[opts.instancePath] = Array.from(image.data)
              texture.commit(image)
            }}
          }
        }, variant)
      },
      drawAt() {}
    }`
  )
  const executablePath = findCaptureBrowser(process.env, homedir())
  assert.ok(executablePath)
  const browser = await puppeteer.launch({
    executablePath,
    args: ['--no-sandbox', '--allow-file-access-from-files', '--use-gl=angle', '--use-angle=gl-egl']
  })
  try {
    for (const [index, path] of ['rain', 'isolate'].entries()) {
      const doc = {
        assemblyVersion: 'qpa/1.1.0',
        composition: { id: 'figure', width: 128, height: 176, fps: 24, durationFrames: 12, seed: 4 },
        theme: { base: 'dark-grid' },
        components: [{ path, stage: 'pixi', component: { id, version: '1.0.0' } }]
      }
      const { artifact } = await compileAssembly(doc, {
        root: project,
        outDir: resolve('out/figure-page-' + path),
        packagedComponentRoot: join(root, 'components'),
        toolchainRoot: root,
        theme: loadTheme(root, doc.theme.base, root),
        themeId: doc.theme.base
      })
      const page = await browser.newPage()
      await page.setViewport({ width: 128, height: 176 })
      await page.goto(pathToFileURL(artifact.entry).href)
      const got = await page.evaluate(async (key) => {
        await window.__ready
        window.__timelines.figure.time(1 / 24)
        return globalThis.figureTextures[key]
      }, path)
      const reference = decodePng(illustrate(variants[index])).data
      assert.deepEqual(Uint8Array.from(got), Uint8Array.from(reference))
      if (path === 'isolate') assert.equal(got[3], 0)
      const screen = decodePng(await page.screenshot())
      assert.ok(new Set(screen.data).size > 24)
      await page.close()
    }
  } finally {
    await browser.close()
  }
})
