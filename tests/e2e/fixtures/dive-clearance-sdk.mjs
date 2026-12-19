import assert from 'node:assert/strict'
import { cpSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { compileAssembly, loadTheme } from '@framegantry/sdk'
import puppeteer from 'puppeteer-core'

const root = process.cwd()
const example = join(root, 'node_modules/@framegantry/sdk/examples/scenery')
const themeId = 'dark-grid'
const browser = await puppeteer.launch({
  executablePath: process.env.FRAMEGANTRY_CONTACT_CHROME,
  args: ['--no-sandbox', '--allow-file-access-from-files', '--use-gl=angle', '--use-angle=gl-egl']
})
const read = (path) => JSON.parse(readFileSync(path, 'utf8'))
const proof = {}
let frame
const first = { id: 'first', at: [-0.82, 0, 0], size: [0.44, 0.46, 6] }
const neighbor = { id: 'neighbor', at: [-1.04, 0, 0], size: [0.1, 1.6, 6] }
// This blocker is encountered during descent, not at the later water-root sample.
const midflight = { id: 'midflight', at: [-1.04, 1.52, 0], size: [0.1, 0.17, 6] }
const impossible = { id: 'impossible', at: [-0.92, 0, 0], size: [10, 0.8, 6] }
try {
  for (const [name, fields, decor, failure] of [
    ['clear', [], false],
    ['decoration', [], true],
    ['single', [first], false],
    ['neighbor', [first, neighbor], false],
    ['neighbor-reversed', [neighbor, first], false],
    ['inside-flight', [first, midflight], false],
    ['impossible', [impossible], false, /no certified reachable pose.*impossible/]
  ]) {
    const project = join(root, 'out', 'dive-clearance', name)
    const dir = join(project, 'components/shots/support-study')
    mkdirSync(dir, { recursive: true })
    cpSync(join(example, 'components/shots/support-study'), dir, { recursive: true })
    const doc = read(join(example, 'support-study.json'))
    const { width, height, fps } = doc.composition
    // No bypasses or behavior flags: same formal installed authoring, dive,
    // water and camera; only existing SceneDoc physical declarations differ.
    writeFileSync(
      join(dir, 'src/index.ts'),
      `export default {
      mount(el,ctx) {
        ctx.asset('assets/contact.wav')
        const camera={type:'fixed',position:[3.5,2.0,6.0],lookAt:[-0.6,0.5,0]}
        const sky={kind:'gradient',zenith:'color.surface',horizon:'color.muted',sun:{elevation:45,azimuth:30}}
        const declared=${JSON.stringify(fields)}
        if(declared.length) {
          const built=ctx.scene3d.buildScene({
            camera,sky,terrain:null,lights:[],timeline:{durationFrames:ctx.frames},
            entities:declared.map(({id,at,size})=>({
              id,model:id,transform:{position:at},physics:{motion:'static',collider:{shape:'box',size}}
            }))
          },{
            models:Object.fromEntries(declared.map(({id,size})=>[id,{
              materials:{wood:{base:'color.warning'}},
              nodes:[{id:'wall',type:'box',size,material:'wood'}]
            }])),
            clock:ctx.clock
          })
          // Mount the authored scene and its physics in this component. Its
          // auxiliary sky is not drawn; direct below owns the shot's sky.
          built.sky.mesh.visible=false
          ctx.scene.add(built.root)
        }
        el.take=ctx.scene3d.direct(ctx,{
          camera,sky,
          water:{angularSpeed:1.44,size:[2,6],level:0,color:'color.accent',segments:24},
          pieces:${decor ? JSON.stringify({ materials: { wall: { kind: 'wood', color: 'color.warning' } }, groups: [{ parts: [{ kind: 'box', at: first.at, size: first.size, material: 'wall' }] }] }) : 'undefined'},
          cast:{dives:[{id:'jump',launch:[-0.92,0.8,-1.2],velocity:[0,1.1,1.2],takeoff:0}]},
          spray:{count:16,radius:0.012},
          contactSound:{asset:'assets/contact.wav'}
        })
      },
      drawAt({el,clock,scene}) {
        el.take.setFrame(clock)
        const point=scene.getObjectByName('dive-endpoint:jump')
        const water=scene.getObjectByName('water')
        globalThis.diveObserved={
          endpoint:point.position.toArray(), contact:el.take.impacts,
          visibleWaves:water.material.uniforms.uImpacts?.value.filter((slot)=>slot.z>=0).length??0,
          frame:clock.localFrame
        }
      }
    }`
    )
    const { artifact } = await compileAssembly(doc, {
      root: project,
      outDir: join(project, 'build'),
      themeId,
      theme: loadTheme(root, themeId)
    })
    const page = await browser.newPage()
    try {
      const errors = [],
        audio = []
      page.on('pageerror', (error) => errors.push(String(error)))
      page.on('console', (message) => {
        const event = /^__renderSdk:contact-audio-event (.*)$/.exec(message.text())
        if (event) audio.push(JSON.parse(event[1]).event)
      })
      await page.setViewport({ width, height })
      await page.goto(pathToFileURL(artifact.entry).href)
      const readiness = await page.evaluate(async () => {
        try {
          await window.__ready
          return { ok: window.__renderSdk.ready?.ok, digest: window.__renderSdk.ready }
        } catch (error) {
          return { ok: false, error: String(error) }
        }
      })
      if (failure) {
        assert.equal(readiness.ok, false, JSON.stringify(readiness))
        assert.match(readiness.error ?? errors.join('\n'), failure)
        assert.deepEqual(audio, [], 'a refused pose publishes no water-contact sound')
        assert.equal(await page.evaluate(() => globalThis.diveObserved), undefined, 'no accepted draw after refusal')
        proof[name] = { readiness, audio }
        continue
      }
      assert.equal(readiness.ok, true, JSON.stringify(readiness))
      if (name === 'clear') {
        assert.equal(audio.length, 1)
        frame = Math.ceil(audio[0].time * fps) + 1
      }
      const sample = async (f) => {
        await page.evaluate((seconds) => {
          window.__timelines['support-study'].time(seconds)
        }, f / fps)
        return page.evaluate(() => globalThis.diveObserved)
      }
      const selected = await sample(frame)
      assert.equal(selected.frame, frame)
      const png = Buffer.from(await page.screenshot())
      writeFileSync(join(project, 'adopted.png'), png)
      await sample(frame + 2)
      assert.deepEqual(await sample(frame), selected, 'adopted pose and water source are seek-independent')
      assert.deepEqual(errors, [])
      if (name === 'clear') {
        assert.equal(selected.contact.length, 1)
        assert.equal(selected.contact[0].seconds, audio[0].time)
        assert.ok(Math.abs(selected.endpoint[0]) < 1 && selected.visibleWaves > 0)
      } else if (name === 'decoration') {
        assert.deepEqual(selected, proof.clear.selected, 'pure visual blocker does not change the motion')
        assert.deepEqual(audio, proof.clear.audio)
        assert.notDeepEqual(png, proof.clear.png, 'decoration itself is still visible')
      } else {
        assert.deepEqual(audio, [])
        assert.deepEqual(selected.contact, [])
        assert.equal(selected.visibleWaves, 0)
        assert.ok(selected.endpoint[0] < -1.02, 'solved visible terminal clears the water and primary declared box')
        assert.notDeepEqual(png, proof.clear.png)
        if (name === 'neighbor' || name === 'inside-flight') {
          assert.ok(selected.endpoint[0] < -1.09, 'avoids the additional box, even when only intersected midflight')
          assert.notDeepEqual(selected.endpoint, proof.single.selected.endpoint)
        }
        if (name === 'neighbor-reversed') {
          assert.deepEqual(
            selected,
            proof.neighbor.selected,
            'physical declaration order does not alter the pose or effects'
          )
          assert.deepEqual(audio, proof.neighbor.audio)
        }
      }
      proof[name] = { selected, audio, png }
    } finally {
      await page.close()
    }
  }
} finally {
  await browser.close()
}
console.log(
  JSON.stringify(Object.fromEntries(Object.entries(proof).map(([name, { png: _png, ...receipt }]) => [name, receipt])))
)
