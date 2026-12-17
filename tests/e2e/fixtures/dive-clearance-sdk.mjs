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
try {
  for (const [name, boxX] of [
    ['clear', 1.7],
    ['blocked', -0.82]
  ]) {
    const project = join(root, 'out', 'dive-clearance', name)
    const dir = join(project, 'components/shots/support-study')
    mkdirSync(dir, { recursive: true })
    cpSync(join(example, 'components/shots/support-study'), dir, { recursive: true })
    const doc = read(join(example, 'support-study.json'))
    const { width, height, fps } = doc.composition
    // Both use the very same dive, water and camera. Move a real fixed box
    // drawn by the formal authoring API, not an "avoid" or "adopt" test flag.
    writeFileSync(
      join(dir, 'src/index.ts'),
      `export default {
      mount(el,ctx) {
        ctx.asset('assets/contact.wav')
        el.take=ctx.scene3d.direct(ctx,{
          camera:{type:'fixed',position:[3.5,2.0,6.0],lookAt:[-0.6,0.5,0]},
          sky:{kind:'gradient',zenith:'color.surface',horizon:'color.muted',sun:{elevation:45,azimuth:30}},
          water:{size:[2,6],level:0,color:'color.accent',segments:24},
          pieces:{materials:{wall:{kind:'wood',color:'color.warning'}},
            groups:[{parts:[{kind:'box',at:[${boxX},0,0],size:[0.44,0.46,6],material:'wall'}]}]},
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
      assert.equal(
        await page.evaluate(async () => {
          await window.__ready
          return window.__renderSdk.ready.ok
        }),
        true
      )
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
      } else {
        assert.deepEqual(audio, [])
        assert.deepEqual(selected.contact, [])
        assert.equal(selected.visibleWaves, 0)
        assert.ok(selected.endpoint[0] < -1.02, 'solved visible terminal actually clears the water and fixed obstacle')
        assert.notDeepEqual(png, proof.clear.png, 'the constrained visible scene is not a reused rendering')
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
  JSON.stringify(
    Object.fromEntries(Object.entries(proof).map(([name, { selected, audio }]) => [name, { selected, audio }]))
  )
)
