import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { pathToFileURL } from 'node:url'
import puppeteer from 'puppeteer-core'
import { compileAssembly } from '@framegantry/compiler'
import { EXPECTED_GL_FLAGS, findCaptureBrowser } from '@framegantry/runtime'
import { fixtureTheme, fixtureManifest } from '../helpers/engine-fixtures.ts'
import { assertPixiPackages } from '../../packages/engine/compiler/src/adapters/pixi.ts'

const root = process.cwd()
const lock = JSON.parse(readFileSync(join(root, 'package-lock.json'), 'utf8')).packages
const versions = (id) => ({ name: id, version: lock['node_modules/' + id].version })
const digest = (file) => createHash('sha256').update(readFileSync(file)).digest('hex')

test('编译核对 Pixi 核心、滤镜子包和复制结果', () => {
  assertPixiPackages(versions, true)
  for (const bad of ['pixi.js', 'pixi-filters', '@pixi/filter-crt'])
    assert.throws(
      () => assertPixiPackages((id) => (id === bad ? { name: id, version: '0.0.1' } : versions(id)), true),
      /E_PIXI_VERSION/
    )
  assert.throws(() => assertPixiPackages(versions, false), /E_PIXI_VENDOR_COPY/)
})

test('启用 Pixi 的页面实载锁定核心和共用核心的滤镜，DOM 单独编译时无注入', async (t) => {
  const base = join(root, 'out/scene')
  mkdirSync(base, { recursive: true })
  const project = mkdtempSync(join(base, 'pixi-'))
  const browser = await puppeteer.launch({
    executablePath: findCaptureBrowser(process.env, homedir()),
    args: ['--no-sandbox', '--allow-file-access-from-files', ...EXPECTED_GL_FLAGS]
  })
  t.after(() => browser.close())
  for (const stage of ['dom', 'pixi']) {
    const pixi = stage === 'pixi'
    const name = 'marker-' + stage
    const path = join(project, 'components/effects', name)
    mkdirSync(join(path, 'src'), { recursive: true })
    const manifest = fixtureManifest('effect.' + name, stage)
    const theme = fixtureTheme()
    if (pixi) {
      Object.assign(manifest.capabilities, { requiresPixi: true, requiresWebGL: true, perFrameRender: true })
      manifest.drawContract.perFrameRender = true
      Object.assign(theme.semantic, {
        'raster.dot.size': '3',
        'raster.dot.angle': '0',
        'raster.threshold': '0.5',
        'raster.dither.matrix': '4',
        'raster.pixel.scale': '1',
        'raster.channel.offset': '1',
        'raster.crt.curvature': '1',
        'raster.crt.line.width': '1',
        'raster.crt.line.contrast': '0.2'
      })
    }
    writeFileSync(join(path, 'manifest.json'), JSON.stringify(manifest))
    writeFileSync(
      join(path, 'src/index.ts'),
      pixi
        ? "export default {mount(el,o){o.pixi.stage.filters=['halftone','pixelate','rgbSplit','crt'].map(k=>o.pixi.filter(k))},drawAt(){}}"
        : 'export default {mount(){},drawAt(){}}'
    )
    const outDir = join(project, stage)
    const { artifact } = await compileAssembly(
      {
        assemblyVersion: 'qpa/1.1.0',
        composition: { id: 'check-vendor', width: 128, height: 72, fps: 24, durationFrames: 3, seed: 5 },
        theme: { base: theme.id },
        components: [{ path: 'marker', stage, component: { id: manifest.id, version: manifest.version } }]
      },
      { root: project, toolchainRoot: root, theme, themeId: theme.id, outDir }
    )
    const page = await browser.newPage()
    await page.goto(pathToFileURL(artifact.entry).href)
    const evidence = await page.evaluate(async () => {
      await window.__ready
      const version = window.PIXI?.VERSION ?? null
      const scripts = [...document.scripts].filter((s) => s.src.includes('/vendor/pixi')).length
      if (!version) return { version, scripts }
      const verify = (overrides) => {
        try {
          window.__renderSdkPixiAdapter.installPixiRuntime({ PIXI, PIXI_FILTERS, ...overrides }, true)
          return 'accepted'
        } catch (error) {
          return error.message
        }
      }
      return {
        version,
        scripts,
        filters: Object.keys(PIXI_FILTERS)
          .sort()
          .filter((key) => PIXI_FILTERS[key].prototype instanceof PIXI.Filter),
        badCore: verify({ PIXI: { ...PIXI, VERSION: '8.0.0' } }),
        badFilter: verify({ PIXI_FILTERS: { ...PIXI_FILTERS, DotFilter: class {} } })
      }
    })
    await page.close()
    if (!pixi) {
      assert.deepEqual(evidence, { version: null, scripts: 0 })
      continue
    }
    const sha = digest(join(outDir, 'vendor/pixi.min.js'))
    assert.equal(sha, digest(join(root, 'node_modules/pixi.js/dist/pixi.min.js')))
    assert.equal(evidence.version, versions('pixi.js').version)
    assert.equal(evidence.scripts, 3)
    assert.deepEqual(evidence.filters, ['CRTFilter', 'DotFilter', 'PixelateFilter', 'RGBSplitFilter'])
    assert.match(evidence.badCore, /E_PIXI_VERSION/)
    assert.match(evidence.badFilter, /E_PIXI_FILTER_VERSION/)
    t.diagnostic(JSON.stringify({ ...evidence, sha }))
  }
})
