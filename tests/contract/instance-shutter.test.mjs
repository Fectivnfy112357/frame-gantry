import { test } from 'node:test'
import assert from 'node:assert/strict'
import { join } from 'node:path'
import { mkdirSync, mkdtempSync, writeFileSync, rmSync } from 'node:fs'
import { homedir } from 'node:os'
import { pathToFileURL } from 'node:url'
import puppeteer from 'puppeteer-core'
import { compileAssembly, readExposurePage } from '@framegantry/compiler'
import { ASSEMBLY_VERSION } from '@framegantry/schema'
import { findCaptureBrowser } from '@framegantry/runtime'
import { fixtureTheme, fixtureManifest } from '../helpers/engine-fixtures.ts'

const register = `
     const window = {fromSeconds:0, toSeconds:3/24}
     o.domain.add({
       identity: {instancePath:o.instancePath, objectId:'mark', resultName:'position'},
       cache:{seed:null,units:'px',stepSeconds:null,assets:[],solverVersion:'v1'},
       inputVersion:'motion',dependencies:[],control:[],window,
       execution:{ level:'L1', error:{bound:0,unit:'px',reference:'exact',metric:'absolute',...window},
         maxError:1, query:seconds=>seconds*24 }
     }, consume)
`

function fixture(t, mode = 'static') {
  const root = process.cwd()
  mkdirSync(join(root, 'out'), { recursive: true })
  const base = mkdtempSync(join(root, 'out/instance-shutter-'))
  t.after(() => rmSync(base, { recursive: true, force: true }))
  const packagedComponentRoot = join(base, 'components')
  const component = join(packagedComponentRoot, 'effects/marker')
  mkdirSync(join(component, 'src'), { recursive: true })
  const pixi = mode === 'pixi'
  const stage = pixi ? 'pixi' : 'dom'
  const manifest = fixtureManifest('effect.marker', stage, ['color.text'])
  if (pixi) {
    manifest.capabilities.requiresPixi = manifest.capabilities.requiresWebGL = true
    manifest.capabilities.perFrameRender = manifest.drawContract.perFrameRender = true
  }
  writeFileSync(join(component, 'manifest.json'), JSON.stringify(manifest))
  writeFileSync(
    join(component, 'src/index.ts'),
    pixi
      ? `
 export default {
   mount(s,o) {
     s.texture=o.pixi.texture({width:2,height:2})
     s.base=o.raster.create(2,2,[77,0,0,255])
     const consume=value=>{
       s.previous=s.image
       s.image=o.raster.create(2,2,[value+32,0,0,255])
       if(!s.first)s.first=s.image
     }
     ${register}
   },
   drawAt({el:s,raster:r,frameIndex}){
     const report=[frameIndex,r.pixelAt(s.base,0,0)[0],r.pixelAt(s.image,0,0)[0]]
     for (const stale of [s.previous,s.first]){
       if(!s.previous)break
       try {r.pixelAt(stale,0,0)} catch(err){ report.push(err.code) }
       try {s.texture.commit(stale)} catch(err){ report.push(err.message.split(':')[0]) }
     }
     s.texture.commit(s.image)
     console.info('sample='+JSON.stringify(report))
   }
 }`
      : `
 export default {
   mount(s,o){
     const i=['full','short','still'].indexOf(o.instancePath)
     s.mark=o.dom.box({x:0,y:5+20*i,w:4,h:8,background:'color.text'})
     if(${mode === 'dynamic'} && i === 2){
       const consume=value=>{s.position=value}
       ${register}
     }
   },
   drawAt({el,frameIndex,clock,filmTime}){
     if(clock.localFrame!==frameIndex || filmTime!==frameIndex/clock.fps)throw Error('clock mismatch')
     el.mark.set({x:Math.round(12+16*(el.position??frameIndex))})
   }
 }`
  )
  const theme = fixtureTheme()
  if (pixi)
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
  const doc = {
    assemblyVersion: ASSEMBLY_VERSION,
    composition: { id: 'exposure-scales', width: 128, height: 72, fps: 24, durationFrames: 3, seed: 5 },
    theme: { base: theme.id },
    components: (pixi ? ['source'] : ['full', 'short', 'still']).map((path) => ({
      path,
      component: { id: manifest.id, version: manifest.version },
      stage
    }))
  }
  return (options) =>
    compileAssembly(doc, {
      root,
      packagedComponentRoot,
      theme,
      themeId: theme.id,
      toolchainRoot: root,
      outDir: mkdtempSync(join(base, 'build-')),
      subframe: true,
      ...options
    })
}

test('同一曝光样本可用不同快门，输出中心不因端点裁窗或乱序请求漂移', async (t) => {
  const scales = { short: 0.5, still: 0 }
  const { artifact } = await fixture(t)({ instanceShutter: scales })
  scales.short = 1
  const browser = await puppeteer.launch({
    executablePath: findCaptureBrowser(process.env, homedir()),
    args: ['--no-sandbox', '--disable-dev-shm-usage']
  })
  try {
    const page = await browser.newPage()
    const errors = []
    page.on('pageerror', (e) => errors.push(e.message))
    async function positions(time, frame) {
      const file = readExposurePage(artifact)
      writeFileSync(file, readExposurePage(artifact, time, false, frame))
      await page.goto(pathToFileURL(file).href)
      await page.waitForFunction(() => window.__renderSdk?.ready?.ok, { timeout: 5000 })
      return page.evaluate(() => Array.from(document.querySelectorAll('[data-instance] > div'), (n) => n.style.left))
    }
    assert.deepEqual(await positions(1.25, 1), ['32px', '30px', '28px'])
    assert.deepEqual(await positions(0.125, 0), ['14px', '13px', '12px'])
    assert.deepEqual(await positions(0.75, 1), ['24px', '26px', '28px'])
    assert.deepEqual(await positions(1.25, 1), ['32px', '30px', '28px'])
    assert.deepEqual(errors, [])
    assert.throws(() => readExposurePage(artifact, 1.25, false, 2), /E_EXPOSURE_FRAME/)
  } finally {
    await browser.close()
  }
})

test('实例快门拒绝挂载时注册的动态结果，同页未缩放的实例仍可动态求值', async (t) => {
  const compile = fixture(t, 'dynamic')
  const browser = await puppeteer.launch({
    executablePath: findCaptureBrowser(process.env, homedir()),
    args: ['--no-sandbox', '--disable-dev-shm-usage']
  })
  try {
    const page = await browser.newPage()
    for (const restricted of [false, true]) {
      const { artifact } = await compile({ instanceShutter: restricted ? { still: 0 } : { short: 0.5 } })
      const file = readExposurePage(artifact)
      writeFileSync(file, readExposurePage(artifact, 0.75, false, 1))
      await page.goto(pathToFileURL(file).href)
      const result = await page.evaluate(async () => {
        try {
          await window.__ready
        } catch (e) {
          return [e.code, e.message]
        }
        return Array.from(document.querySelectorAll('[data-instance] > div'), (n) => n.style.left)
      })
      if (restricted) {
        assert.equal(result[0], 'E_EXPOSURE_INSTANCE')
        assert.match(result[1], /still/)
      } else assert.deepEqual(result, ['24px', '26px', '24px'])
    }
  } finally {
    await browser.close()
  }
})

test('动态求值签发的图在同一次绘制可读可上传，前次求值的图失效，挂载图保留', async (t) => {
  const { artifact } = await fixture(t, 'pixi')({ subframe: false })
  const browser = await puppeteer.launch({
    executablePath: findCaptureBrowser(process.env, homedir()),
    args: ['--no-sandbox', '--disable-dev-shm-usage', '--use-angle=swiftshader', '--enable-unsafe-swiftshader']
  })
  try {
    const page = await browser.newPage()
    const seen = []
    page.on('console', (msg) => {
      if (msg.text().startsWith('sample=')) seen.push(JSON.parse(msg.text().slice(7)))
    })
    await page.goto(pathToFileURL(artifact.entry).href)
    await page.evaluate(async () => {
      await window.__ready
      const tl = window.__timelines['exposure-scales']
      for (const at of [1, 1.1, 0, 2]) tl.seek(at / 24, false)
    })
    const expired = ['E_RASTER_PASS', 'E_PIXI_TEXTURE_SOURCE_OWNER']
    assert.deepEqual(seen, [
      [0, 77, 32],
      ...[1, 1, 0, 2].map((frame) => [frame, 77, 32 + frame, ...expired, ...expired])
    ])
  } finally {
    await browser.close()
  }
})

test('拒绝无子帧页、无效目标、重复显示层与越界的快门比例', async (t) => {
  const compile = fixture(t)
  for (const options of [
    { subframe: false, instanceShutter: { short: 0 } },
    { instanceShutter: { absent: 0.5 } },
    { instanceShutter: { still: 0 }, displayReferenceInstances: ['still'] },
    { instanceShutter: { short: 1.01 } },
    { instanceShutter: { short: NaN } },
    { instanceShutter: { short: -1 } }
  ])
    await assert.rejects(compile(options), /E_EXPOSURE_INSTANCE/)
})
