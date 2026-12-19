import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, copyFileSync, existsSync, writeFileSync, readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { homedir } from 'node:os'
import puppeteer from 'puppeteer-core'
import { PNG } from 'pngjs'
import { findCaptureBrowser } from '../../packages/engine/runtime/src/render-env.ts'
import { renderHostHtml } from '../../packages/engine/compiler/src/host-template.ts'
import { bundleVendor } from '../../packages/engine/compiler/src/bundle.ts'
import { readFontFacts } from '../../packages/engine/compiler/src/font-file.ts'
import { gradeLayersAndComposite } from '../../packages/engine/postprocess/src/layers.ts'

const executablePath = findCaptureBrowser(process.env, homedir())
assert.ok(executablePath, 'capture browser required for vector page contract test')
const font = '/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf'
test('CT-VECTOR-PAGE-01 宿主页分数尺寸、整层遮罩与独立调色', async () => {
  mkdirSync('out', { recursive: true })
  const dir = mkdtempSync(resolve('out/vector-page-'))
  mkdirSync(join(dir, 'vendor'))
  copyFileSync('node_modules/gsap/dist/gsap.min.js', join(dir, 'vendor/gsap.min.js'))
  for (const [name, path] of [
    ['Vector', 'adapters/vector-page'],
    ['Primitives', 'primitives/index'],
    ['DomainMount', 'domain-mount']
  ]) {
    const bundle = await bundleVendor(resolve('packages/engine/compiler/src/' + path + '.ts'), '__renderSdk' + name, {
      toolchainRoot: process.cwd()
    })
    writeFileSync(join(dir, name + '.js'), bundle.text)
  }
  const arabic = existsSync(font)
  if (arabic) copyFileSync(font, join(dir, 'face.ttf'))
  writeFileSync(
    join(dir, 'sample.js'),
    `
window.Target={mount(_,o){
const fill={kind:'solid',token:'ink'}
o.dom.vectorLayer({width:320,height:180,clip:[-40,-10,360,190],atoms:[{kind:'arc',center:[160,90],radius:75,sweep:360,fill},{kind:'marker',points:[[90,90],[100,90],[200,90]],radius:3,fill}],mask:[{kind:'arc',center:[160,90],radius:45,sweep:360,fill}]})
o.dom.vectorLayer({width:320,height:180,clip:[320,0,80,180],atoms:[{kind:'arc',center:[160,90],radius:80,sweep:360,fill}]})
},drawAt(){}}
window.Reference={mount(_,o){o.dom.box({x:0,y:0,w:40,h:40,background:'reference'})
${arabic ? "o.dom.text({text:'سلام',font:'face',direction:'rtl',lang:'ar',x:60,y:30})" : ''}
},drawAt(){}}
`
  )
  const plan = { compositionId: 'sample', compositionWidth: 360, compositionHeight: 640, durationFrames: 8, fps: 24 }
  const instances = ['Target', 'Reference'].map((globalName, i) => ({
    globalName,
    instancePath: globalName,
    componentId: globalName,
    startFrame: 0,
    endFrame: 8,
    layer: i + 2,
    allowedTokens: ['ink'],
    slots: {},
    ...(!i ? { layout: { designWidth: 320, designHeight: 180, origin: 'top-left' } } : {})
  }))
  const browser = await puppeteer.launch({ executablePath, args: ['--no-sandbox'] })
  try {
    const page = await browser.newPage()
    await page.setViewport({ width: 360, height: 640 })
    const layers = []
    for (const id of ['backdrop', 'pixi', 'dom']) {
      const folder = join(dir, id)
      mkdirSync(folder)
      const html = renderHostHtml({
        plan,
        instances,
        layerFilter: id,
        scriptFiles: ['./sample.js'],
        vendorScripts: ['./Primitives.js', './Vector.js', './DomainMount.js'],
        themeTokens: { ink: '#e02030' },
        extraCss:
          ':root{--reference:#00ff00;--face:TestFace}' +
          (arabic ? '@font-face{font-family:TestFace;src:url("./face.ttf")}' : ''),
        fontFacts: arabic ? [{ family: 'TestFace', ranges: readFontFacts(font).ranges }] : []
      })
      const path = join(dir, id + '.html')
      writeFileSync(path, html)
      await page.goto(pathToFileURL(path).href)
      assert.equal(await page.evaluate(() => window.__ready), true)
      if (id === 'pixi') {
        const dims = await page.evaluate(() => {
          const r = document.querySelector('svg').getBoundingClientRect()
          return [r.width, r.height, r.top]
        })
        assert.deepEqual(dims, [360, 202.5, 218.75])
        const vectorStructure = await page.evaluate(() => {
          const [visible, cropped] = Array.from(document.querySelectorAll('svg')).filter(
            (el) => el.getAttribute('viewBox') === '0 0 320 180'
          )
          const clip = visible.querySelector('clipPath rect')
          return {
            crop: ['x', 'y', 'width', 'height'].map((key) => clip.getAttribute(key)),
            mask: visible.querySelector('mask').getAttribute('mask-type'),
            empty: cropped.children.length,
            allocatedCanvases: cropped.parentElement.querySelectorAll('canvas').length
          }
        })
        assert.deepEqual(vectorStructure, {
          crop: ['0', '0', '320', '180'],
          mask: 'alpha',
          empty: 0,
          allocatedCanvases: 0
        })
        const pathAt = (frame) =>
          page.evaluate((f) => {
            window.__timelines.sample.time(f / 24)
            return document.querySelector('svg > g path:last-child').getAttribute('d')
          }, frame)
        const start = await pathAt(0)
        assert.notEqual(await pathAt(4), start)
        assert.equal(await pathAt(0), start)
        assert.equal(await page.$eval('svg', (el) => el.getAttribute('height')), '202.5')
      }
      if (id === 'dom' && arabic) {
        const runs = await page.evaluate(() => window.__renderSdk.fontRuns)
        assert.equal(runs[0].direction, 'rtl')
        assert.ok(runs[0].boxes[0][2] > 0)
        const session = await page.createCDPSession()
        await session.send('DOM.enable')
        await session.send('CSS.enable')
        const { root } = await session.send('DOM.getDocument')
        const { nodeId } = await session.send('DOM.querySelector', { nodeId: root.nodeId, selector: '[lang="ar"]' })
        const { fonts } = await session.send('CSS.getPlatformFontsForNode', { nodeId })
        assert.equal(fonts.length, 1)
        assert.equal(fonts[0].isCustomFont, true)
        assert.ok(fonts[0].glyphCount > 0 && fonts[0].glyphCount < 4)
      }
      await page.screenshot({ path: join(folder, 'frame_000001.png'), omitBackground: true })
      layers.push({ id, dir: folder, cubeFile: null })
    }
    const cube = join(dir, 'swap.cube')
    writeFileSync(cube, 'LUT_3D_SIZE 2\n0 0 0\n0 1 0\n1 0 0\n1 1 0\n0 0 1\n0 1 1\n1 0 1\n1 1 1\n')
    async function composite(name) {
      const result = await gradeLayersAndComposite({ layers, outDir: join(dir, name), fps: 24, expectFrames: 1 })
      const { data } = PNG.sync.read(readFileSync(join(result.outDir, 'frame_000001.png')))
      return (x, y) => Array.from(data.subarray((y * 360 + x) * 4, (y * 360 + x) * 4 + 3))
    }
    const before = await composite('before')
    layers[1].cubeFile = cube
    const after = await composite('after')
    assert.deepEqual(before(180, 320), [224, 32, 48])
    assert.deepEqual(after(180, 320), [32, 224, 48])
    assert.deepEqual(before(10, 10), [0, 255, 0])
    assert.deepEqual(after(10, 10), before(10, 10))
    assert.deepEqual(before(240, 320), [0, 0, 0])
    assert.deepEqual(after(240, 320), before(240, 320))
  } finally {
    await browser.close()
  }
})
