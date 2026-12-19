import assert from 'node:assert/strict'
import { cpSync, readFileSync, writeFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { dirname, join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { compileAssembly, loadTheme } from '@framegantry/sdk'
import puppeteer from 'puppeteer-core'

const root = process.cwd()
const example = 'node_modules/@framegantry/sdk/examples/scenery'
const component = 'components/shots/support-study'
cpSync(join(example, component), component, { recursive: true })
const initialManifest = JSON.parse(readFileSync(join(component, 'manifest.json'), 'utf8'))
writeFileSync(
  join(component, 'src/index.ts'),
  `export default {
  mount(el, ctx) {
    const start = 1/4, end = 7/4
    const ground = (x,z) => [x,2,z]
    const phase = (fromSeconds,toSeconds,choice) => ({ fromSeconds,toSeconds,...choice })
    el.take = ctx.scene3d.direct(ctx, {
      camera: {type:'fixed',position:[2.2,1.65,2.4],lookAt:[0,.65,.1]},
      sky: {kind:'gradient',zenith:'color.surface',horizon:'color.muted',sun:{elevation:48,azimuth:30}},
      pieces: {materials:{wood:{kind:'wood',color:'color.warning'}},groups:[{
        id:'platform',from:[0,.05,.27],to:[.08*(ctx.frames-1)/ctx.fps,.05,.27],spin:[0,.9,0],
        parts:[{kind:'box',at:[0,0,0],size:[.8,.1,.4],material:'wood',topAnchors:{foot:[-.085,0]}}]
      }]},
      cast: {gait:{
        id:'walker',height:1.62,fromSeconds:start,toSeconds:end,rayDistance:3,lift:.09,
        terrain:{size:[3,3],segments:8,heightScale:.12,seed:19,colorBand:{low:'color.muted',mid:'color.accent',high:'color.surface'}},
        root:{from:[0,.9,-.14],to:[0,.9,.32],yaw:0},
        feet:{
          left:[phase(start,.5,{ground:ground(-.085,-.2)}),phase(1,end,{support:{instancePath:ctx.instancePath,objectId:'platform',resultName:'foot'}})],
          right:[phase(start,1,{ground:ground(.085,-.03)}),phase(1.375,end,{ground:ground(.085,.43)})]
        }
      }}
    })
    window.__gaitProof = () => {
      ctx.scene.updateMatrixWorld(true)
      const body = ctx.scene.getObjectByName('gait-actor:walker')
      const foot = body.getObjectByName('footL')
      const shoe = foot.children[0]
      const vector = (...p) => new ctx.three.Vector3(...p)
      const sole = foot.localToWorld(vector(0,shoe.position.y-shoe.scale.y,shoe.position.z))
      const terrain = ctx.scene.getObjectByName('terrain')
      const source = new ctx.three.Raycaster(vector(-.085,2,-.2),vector(0,-1,0)).intersectObject(terrain,false)[0].point
      return {sole:sole.toArray(), source:source.toArray(), visible:body.visible, rootY:body.position.y, pelvisY:body.getObjectByName('hip').position.y, impacts:el.take.impacts}
    }
  },
  drawAt({el,clock}) {el.take.setFrame(clock)}
}
`
)
const scene = JSON.parse(readFileSync(join(example, 'support-study.json'), 'utf8'))
scene.theme.overrides['post.grain.amount'] = '0'
const browser = await puppeteer.launch({
  executablePath: process.env.FRAMEGANTRY_CONTACT_CHROME,
  args: ['--no-sandbox', '--allow-file-access-from-files', '--use-gl=angle', '--use-angle=gl-egl']
})
const distance = (a, b) => Math.hypot(...a.map((n, i) => n - b[i]))
const carrier = (t) => [0.08 * t - 0.085 * Math.cos(0.9 * t), 0.1, 0.27 + 0.085 * Math.sin(0.9 * t)]
try {
  let previous
  for (const fps of [24, 60]) {
    writeFileSync(
      join(component, 'manifest.json'),
      JSON.stringify({ ...initialManifest, assets: [], timing: { ...initialManifest.timing, durationFrames: 2 * fps } })
    )
    scene.composition.fps = fps
    scene.composition.durationFrames = 3 * fps
    scene.components[0].startFrame = fps
    const { artifact } = await compileAssembly(scene, {
      root,
      outDir: join(root, 'out', 'terrain-gait-' + fps),
      subframe: true,
      themeId: scene.theme.base,
      theme: loadTheme(root, scene.theme.base)
    })
    const page = await browser.newPage()
    try {
      await page.setViewport({ width: scene.composition.width, height: scene.composition.height })
      await page.goto(pathToFileURL(join(dirname(artifact.entry), 'capture-pages', 'index.exposure.html')).href)
      assert.equal(
        await page.evaluate(async () => {
          await window.__ready
          return window.__renderSdk.ready.ok
        }),
        true
      )
      const read = async (sec) => {
        const proof = await page.evaluate((sec) => {
          window.__timelines['support-study'].time(sec + 1)
          return window.__gaitProof()
        }, sec)
        assert.deepEqual(proof.impacts, [])
        return {
          ...proof,
          digest: createHash('sha256')
            .update(await page.screenshot())
            .digest('hex')
        }
      }
      const high = await read(0.75)
      const initial = await read(0.25)
      const boundary = await read(0.5)
      const landed = await read(1)
      const moved = await read(1.5)
      assert.ok(initial.visible && initial.source[1] !== 0)
      assert.equal(initial.rootY, 0.9)
      assert.ok(initial.pelvisY < 0 && high.pelvisY !== initial.pelvisY)
      assert.ok(distance(initial.sole, initial.source) < 1e-8 && distance(boundary.sole, initial.source) < 1e-8)
      assert.ok(high.sole[1] > initial.sole[1] + 0.05)
      assert.ok(distance(landed.sole, carrier(1)) < 1e-8 && distance(moved.sole, carrier(1.5)) < 1e-8)
      assert.notEqual(initial.digest, high.digest)
      assert.deepEqual(await read(0.75), high)
      assert.equal((await read(1.75)).visible, false)
      if (previous) assert.ok(distance(previous.sole, high.sole) < 1e-8)
      previous = high
    } finally {
      await page.close()
    }
  }
} finally {
  await browser.close()
}
