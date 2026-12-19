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
assert.ok(import.meta.resolve('@framegantry/sdk').includes('/node_modules/@framegantry/sdk/'))
cpSync(join(example, component), component, { recursive: true })
const manifest = JSON.parse(readFileSync(join(component, 'manifest.json'), 'utf8'))
const scene = JSON.parse(readFileSync(join(example, 'support-study.json'), 'utf8'))
scene.theme.overrides['post.grain.amount'] = '0'
writeFileSync(
  join(component, 'src/index.ts'),
  `export default {
    mount(el, ctx) {
      el.take = ctx.scene3d.direct(ctx, {
        camera:{type:'fixed',position:[3.7,2.5,4],lookAt:[.65,.65,0]},
        sky:{kind:'gradient',zenith:'color.surface',horizon:'color.muted',sun:{elevation:48,azimuth:30}},
        pieces:{materials:{wood:{kind:'wood',color:'color.warning'}},groups:[{
          id:'bridge',to:[2,0,0],spin:[0,Math.PI/2,0],
          parts:[{kind:'box',at:[0,.21,0],size:[1.6,.12,1.6],material:'wood'},{kind:'box',at:[-.1,.32,.12],size:[.16,.1,.16],material:'wood'}]
        }]},
        cast:{gait:{
          id:'walker',height:1.62,fromSeconds:.25,toSeconds:1.75,
          terrain:{size:[6,6],segments:8,heightScale:.05,seed:19,colorBand:{low:'color.muted',mid:'color.accent',high:'color.surface'}},
          landingGroups:['bridge'],root:{from:[.25,.9,0],to:[1.75,.9,0],yaw:0},
          rayDistance:2,lift:.1,
          feet:{
            left:[{fromSeconds:.25,toSeconds:1.4,ground:[.15,1,.04]},{fromSeconds:1.52,toSeconds:1.75,ground:[1.41,1,.04]}],
            right:[{fromSeconds:.25,toSeconds:.7,ground:[.34,.13,.13]},{fromSeconds:.89,toSeconds:1.75,ground:[.98,1,.13]}]
          }
        }}
      })
      window.__readLayeredLanding = () => {
        ctx.scene.updateMatrixWorld(true)
        const body = ctx.scene.getObjectByName('gait-actor:walker')
        const bridge = ctx.scene.getObjectByName('landing-surface:bridge')
        const terrain = ctx.scene.getObjectByName('terrain')
        const v = (...p)=>new ctx.three.Vector3(...p)
        const sole = (side) => {
          const foot = body.getObjectByName('foot'+side)
          const shoe = foot.children[0]
          return foot.localToWorld(v(0,shoe.position.y-shoe.scale.y,shoe.position.z))
        }
        const trace = (x,y,z) => new ctx.three.Raycaster(v(x,y,z),v(0,-1,0))
          .intersectObjects([terrain,...bridge.children]).map(({object,point,distance})=>({
            owner:object===terrain?'terrain':object===bridge.children[1]?'step':'bridge',point:point.toArray(),distance
          }))
        const left = sole('L')
        return {
          left:left.toArray(),right:sole('R').toArray(),mark:bridge.worldToLocal(left.clone()).toArray(),
          top:trace(.15,1,.04),under:trace(.34,.13,.13),step:trace(.98,1,.13),impacts:el.take.impacts
        }
      }
    },
    drawAt({el,clock}) {el.take.setFrame(clock)}
  }`
)
const browser = await puppeteer.launch({
  executablePath: process.env.FRAMEGANTRY_CONTACT_CHROME,
  args: ['--no-sandbox', '--allow-file-access-from-files', '--use-gl=angle', '--use-angle=gl-egl']
})
const distance = (a, b) => Math.hypot(...a.map((n, i) => n - b[i]))
try {
  let crossRate
  for (const fps of [24, 60]) {
    writeFileSync(
      join(component, 'manifest.json'),
      JSON.stringify({ ...manifest, assets: [], timing: { ...manifest.timing, durationFrames: 2 * fps + 1 } })
    )
    scene.composition.fps = fps
    scene.composition.durationFrames = 3 * fps + 1
    scene.components[0].startFrame = fps
    const { artifact } = await compileAssembly(scene, {
      root,
      outDir: join(root, 'out', 'layered-landing-' + fps),
      subframe: true,
      themeId: scene.theme.base,
      theme: loadTheme(root, scene.theme.base)
    })
    const file = pathToFileURL(join(dirname(artifact.entry), 'capture-pages', 'index.exposure.html')).href
    async function segment(seconds) {
      const page = await browser.newPage()
      try {
        await page.setViewport({ width: scene.composition.width, height: scene.composition.height })
        await page.goto(file)
        assert.equal(
          await page.evaluate(async () => {
            await window.__ready
            return window.__renderSdk.ready.ok
          }),
          true
        )
        const results = []
        for (const second of seconds) {
          const result = await page.evaluate((t) => {
            window.__timelines['support-study'].time(t + 1)
            return window.__readLayeredLanding()
          }, second)
          assert.deepEqual(result.impacts, [])
          results.push({
            ...result,
            png: createHash('sha256')
              .update(await page.screenshot())
              .digest('hex')
          })
        }
        return results
      } finally {
        await page.close()
      }
    }
    const [start, transition, turned, rewind] = await segment([0.25, 0.89, 1.25, 0.89])
    const [split, outOfOrder] = await segment([1.25, 0.25])
    assert.deepEqual(split, turned, 'cold second capture segment preserves exact matrix and final PNG')
    assert.deepEqual(start, outOfOrder)
    assert.deepEqual(transition, rewind)
    assert.notEqual(start.png, turned.png)
    assert.equal(start.top[0].owner, 'bridge')
    assert.ok(start.top.some(({ owner }) => owner === 'terrain'))
    assert.equal(start.under[0].owner, 'terrain')
    assert.equal(transition.step[0].owner, 'step')
    assert.ok(distance(transition.right, transition.step[0].point) < 1e-8)
    assert.ok(distance(start.left, start.top[0].point) < 1e-8)
    assert.ok(distance(start.right, start.under[0].point) < 1e-8)
    assert.ok(distance(start.mark, turned.mark) < 1e-8, 'off-center foot must retain its original physical deck mark')
    const [x, y, z] = start.left
    assert.ok(distance([1.25 + z, y, 0.25 - x], turned.left) < 1e-8)
    if (crossRate)
      for (const side of ['left', 'right', 'mark']) assert.ok(distance(crossRate[side], turned[side]) < 1e-8)
    crossRate = turned
    console.log(
      JSON.stringify({ fps, world: turned.left, localError: distance(start.mark, turned.mark), sha: turned.png })
    )
  }
} finally {
  await browser.close()
}
