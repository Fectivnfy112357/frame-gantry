import assert from 'node:assert/strict'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { compileAssembly, loadTheme } from '@framegantry/sdk'
import puppeteer from 'puppeteer-core'

const root = process.cwd()
const id = 'shot.articulated-strip'
const dir = join(root, 'components/shots/articulated-strip')
mkdirSync(join(dir, 'src'), { recursive: true })
const manifest = {
  manifestVersion: '1.2.0',
  id,
  version: '1.0.0',
  granularity: 'shot',
  modality: 'mixed',
  inputs: [],
  children: null,
  themeTokens: { consumes: [], optional: [] },
  assets: [],
  license: { source: 'self (procedural planar parts)', license: 'MIT', redistributable: true },
  timing: { durationFrames: 48, cutPointsDeclared: [] },
  randomness: { usesSeed: false },
  acceptance: { maxStillFrames: 0 },
  capabilities: { requiresWebGL: true, requiresThree: false, requiresPixi: true, perFrameRender: true },
  drawContract: { perFrameRender: true, awaitReady: true, deterministic: true },
  failureHints: {}
}
writeFileSync(join(dir, 'manifest.json'), JSON.stringify(manifest))
writeFileSync(
  join(dir, 'src/index.ts'),
  `
export default {
  mount(el, ctx) {
    const nodes = [{
      id: 'strip', parent: null, pivot: {x:155,y:175}, length:185, restAngle:0,
      hinge: (t) => .24*Math.sin(t*6),
      bend: (s,t) => .75*s*Math.sin(t*6), surfaceSamples:24, delaySeconds:.28
    }, {
      id: 'tip', parent: 'strip', attachAt:.85, pivot:{x:0,y:0}, length:40, restAngle:-1.1
    }]
    const solve = ctx.authoring.solve.parts
    if (typeof solve !== 'function') throw Error('missing formal authoring parts')
    let rejected = false
    try { solve([{...nodes[0],representation:'two-sided'}]) } catch (err) { rejected = /thin surface/.test(String(err)) }
    if (!rejected) throw Error('planar authoring must refuse a physical flip')
    el.articulated = { pose:solve(nodes), texture:ctx.pixi.texture({width:640,height:360}), raster:ctx.raster }
  },
  drawAt(ctx) {
    const st = ctx.el.articulated
    const {fps,localFrame} = ctx.clock
    const shape = st.pose(localFrame/fps)
    function layer(id, color, width) {
      const part = shape.get(id)
      const a = Array.from({length:25}, (_,i) => part.point(i/24, width))
      const b = Array.from({length:25}, (_,i) => part.point((24-i)/24, -width))
      return {id, contour:[...a,...b].map(({x,y}) => [x,y]), colors:[color]}
    }
    const img = st.raster.compositeMaterials({
      width:640, height:360, background:'#101219', subsamples:2,
      layers:[layer('strip','#3cade0',8), layer('tip','#edaa5a',5)]
    })
    function expectColor(id, rgba) {
      const {x,y} = shape.get(id).point(.5, 0)
      const color = st.raster.pixelAt(img, Math.floor(x), Math.floor(y))
      if (!color.every((v,i) => v === rgba[i])) throw Error('Missing painted part: '+id+' '+color)
    }
    expectColor('strip',[60,173,224,255])
    expectColor('tip',[237,170,90,255])
    st.texture.commit(img)
  }
}
`
)
const themeId = 'dark-grid'
const browser = await puppeteer.launch({
  executablePath: process.env.FRAMEGANTRY_CONTACT_CHROME,
  protocolTimeout: 18_000,
  args: ['--no-sandbox', '--allow-file-access-from-files', '--use-gl=angle', '--use-angle=gl-egl']
})
try {
  const pictures = []
  for (const fps of [24, 60]) {
    const outDir = join(root, 'out', 'articulated-strip', String(fps))
    const { artifact } = await compileAssembly(
      {
        assemblyVersion: 'qpa/1.1.0',
        theme: { base: themeId },
        composition: { id: 'strip', width: 640, height: 360, fps, durationFrames: 60, seed: 7 },
        components: [{ path: 'strip', stage: 'pixi', component: { id, version: manifest.version } }]
      },
      { root, theme: loadTheme(root, themeId), themeId, outDir }
    )
    const page = await browser.newPage()
    try {
      const errors = []
      page.on('pageerror', (error) => errors.push(String(error)))
      await page.setViewport({ width: 640, height: 360 })
      await page.goto(pathToFileURL(artifact.entry).href)
      await page.evaluate(async () => {
        await window.__ready
      })
      const snap = async (frame) => {
        await page.evaluate(
          (frame, fps) => {
            window.__timelines.strip.time(frame / fps)
          },
          frame,
          fps
        )
        return Buffer.from(await page.screenshot())
      }
      const neutral = await snap(0)
      const moved = await snap(fps / 4)
      await snap(fps / 2)
      assert.deepEqual(await snap(fps / 4), moved)
      assert.notDeepEqual(neutral, moved)
      assert.deepEqual(errors, [])
      pictures.push(moved)
      writeFileSync(join(outDir, 'animated.png'), moved)
    } finally {
      await page.close()
    }
  }
  assert.deepEqual(pictures[0], pictures[1], 'the same source seconds must give the same sheet and attachment pixels')
} finally {
  await browser.close()
}
