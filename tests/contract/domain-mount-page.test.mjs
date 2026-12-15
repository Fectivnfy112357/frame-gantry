import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, mkdirSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { homedir } from 'node:os'
import puppeteer from 'puppeteer-core'
import { PNG } from 'pngjs'
import { compileAssembly } from '@framegantry/compiler'
import { loadTheme } from '@framegantry/sdk'
import { findCaptureBrowser } from '../../packages/engine/runtime/src/render-env.ts'

const root = process.cwd()
const example = join(root, 'packages/sdk/api/examples/scenery')
const project = resolve('out/domain-mount-project')
const component = join(project, 'components/shots/pool')
mkdirSync(join(component, 'src'), { recursive: true })
writeFileSync(join(component, 'manifest.json'), readFileSync(join(example, 'components/shots/pool/manifest.json')))
writeFileSync(
  join(component, 'src/index.ts'),
  `export default {
  mount(el, o) {
    el.take = o.scene3d.direct(o, {
      camera: {type:'path', points:[[0,4,10],[1,4,10]], lookAt:[0,1,0], ease:'linear'},
      sky: {kind:'gradient',zenith:'color.surface',horizon:'color.text',sun:{elevation:30,azimuth:90}},
      water: {size:[10,10],level:0,color:'color.accent',segments:8},
      cast: {dives:[{id:'diver',launch:[0,2,0],velocity:[1,2,0],takeoff:0}]},
      spray: {count:8,radius:0.04}
    })
  },
  drawAt({el, clock}) { el.take.setFrame(clock) }
}`
)
const input = JSON.parse(readFileSync(join(example, 'pool.json'), 'utf8'))
input.composition.width = 480
input.composition.height = 270
const browserPath = findCaptureBrowser(process.env, homedir())
assert.ok(browserPath, 'capture browser required')

async function compile(level, name) {
  const doc = structuredClone(input)
  doc.components[0].solve = level === 'L0' ? { level } : { level, errorBound: 0.1 }
  const outDir = resolve('out', name)
  mkdirSync(outDir, { recursive: true })
  return compileAssembly(doc, {
    root: project,
    outDir,
    packagedComponentRoot: join(root, 'components'),
    toolchainRoot: root,
    theme: loadTheme(root, doc.theme.base, root),
    themeId: doc.theme.base
  })
}

test('正式装配页面先准备真实接触事件再显示水面，不支持的等级拒绝首帧', { timeout: 45000 }, async () => {
  console.info('stage: compile L0')
  const positive = await compile('L0', 'domain-mount-positive')
  console.info('stage: compile L1')
  const negative = await compile('L1', 'domain-mount-negative')
  const absentDoc = structuredClone(input)
  absentDoc.components = [
    { path: 'pulse', stage: 'dom', component: { id: 'effect.pulse', version: '1.0.0' }, solve: { level: 'L0' } }
  ]
  const absent = await compileAssembly(absentDoc, {
    root: project,
    outDir: resolve('out/domain-mount-absent'),
    packagedComponentRoot: join(root, 'components'),
    toolchainRoot: root,
    theme: loadTheme(root, absentDoc.theme.base, root),
    themeId: absentDoc.theme.base
  })
  console.info('stage: launch browser')
  const browser = await puppeteer.launch({
    executablePath: browserPath,
    args: [
      '--no-sandbox',
      '--enable-unsafe-swiftshader',
      '--use-gl=angle',
      '--use-angle=swiftshader',
      '--allow-file-access-from-files'
    ]
  })
  try {
    console.info('stage: new page')
    const page = await browser.newPage()
    await page.setViewport({ width: 480, height: 270 })
    page.on('pageerror', (error) => console.error('PAGE ERROR', error.message))
    page.on('console', (message) => console.info('browser:', message.text()))
    await page.goto(pathToFileURL(absent.artifact.entry).href, { waitUntil: 'domcontentloaded', timeout: 15000 })
    const absentFailure = await page.evaluate(async () => {
      try {
        await window.__ready
        return ''
      } catch (e) {
        return String(e)
      }
    })
    assert.match(absentFailure, /E_DOMAIN_OUTPUT.*pulse.*none/)
    assert.equal(await page.evaluate(() => window.__renderSdk.drawCounts.pulse ?? 0), 0)
    console.info('stage: open negative')
    await page.goto(pathToFileURL(negative.artifact.entry).href, { waitUntil: 'domcontentloaded', timeout: 15000 })
    const failure = await page.evaluate(async () => {
      try {
        await window.__ready
        return ''
      } catch (e) {
        return String(e)
      }
    })
    assert.match(failure, /E_DOMAIN_OUTPUT.*L1/)
    assert.equal(await page.evaluate(() => window.__renderSdk.drawCounts.pool ?? 0), 0)
    console.info('stage: open page')
    await page.goto(pathToFileURL(positive.artifact.entry).href, { waitUntil: 'domcontentloaded', timeout: 15000 })
    console.info('stage: await ready')
    assert.equal(
      await page.evaluate(() =>
        Promise.race([
          window.__ready,
          new Promise((_, reject) => setTimeout(() => reject(new Error('ready timeout')), 15000))
        ])
      ),
      true
    )
    const first = PNG.sync.read(Buffer.from(await page.screenshot()))
    const colours = new Set()
    for (let i = 0; i < first.data.length; i += 4) colours.add(first.data.subarray(i, i + 3).join(','))
    assert.ok(colours.size > 1, 'rendered frame must contain visible variation')
    console.info('stage: seek')
    await page.evaluate(() => {
      window.__timelines.pool.time(1)
    })
    console.info('stage: seek returned')
    assert.ok((await page.evaluate(() => window.__renderSdk.drawCounts.pool)) >= 2)
  } finally {
    console.info('stage: close browser')
    await browser.close()
  }
})
