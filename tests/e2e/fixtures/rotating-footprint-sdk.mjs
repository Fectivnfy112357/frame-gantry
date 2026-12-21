import assert from 'node:assert/strict'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { compileAssembly, loadTheme } from '@framegantry/sdk'
import puppeteer from 'puppeteer-core'

const root = process.cwd()
const id = 'shot.rotating-contact-proof'
const dir = 'components/shots/rotating-contact-proof'
mkdirSync(join(dir, 'src'), { recursive: true })
writeFileSync(
  join(dir, 'manifest.json'),
  JSON.stringify({
    manifestVersion: '1.2.0',
    id,
    version: '1.0.0',
    granularity: 'shot',
    modality: 'three',
    inputs: [{ name: 'mode', type: 'enum', enum: ['moving', 'still', 'unbounded'], required: true }],
    children: null,
    assets: [],
    themeTokens: { consumes: ['color.accent', 'color.text', 'color.warning'] },
    license: { source: 'self', license: 'MIT', redistributable: true },
    timing: { durationFrames: 24 },
    randomness: { usesSeed: false },
    acceptance: {},
    capabilities: { requiresWebGL: true, requiresThree: true, requiresPixi: false, perFrameRender: true },
    drawContract: { perFrameRender: true, awaitReady: true, deterministic: true },
    failureHints: {}
  })
)
writeFileSync(
  join(dir, 'src/index.ts'),
  `
export default {
  mount(el, ctx) {
    const s = ctx.slots.mode
    const rate = s === 'still' ? 0 : Math.PI
    const read = ctx.scene3d.motion.rotatingContacts({
      identity: { subjectId: 'probe', partId: 'origin', surfaceId: 'water' },
      source: { from: 0, to: 1 }, point: [1.5,0,0], pivot: [0,0,0],
      halfSize: [1,2], level: 1,
      radiansPerSecond: s === 'unbounded' ? undefined : rate,
      maxRoots: 16
    })
    const contacts = read({ from: 0, to: 1 })
    const enter = contacts[0]?.event.seconds
    const fence = enter === undefined ? [] : [read({from: 0, to: enter}).length, read({from: enter, to: 1}).length]
    const T = ctx.three
    ctx.light('key').position.set(3, 4, 5)
    ctx.light('ambient')
    ctx.camera.position.set(3, 5, 7)
    ctx.camera.lookAt(0, .35, 0)
    const surface = new T.Mesh(new T.BoxGeometry(2,.08,4), ctx.material('color.accent'))
    surface.position.y = 1
    const marker = new T.Mesh(new T.BoxGeometry(.26,.26,.26), ctx.material('color.warning'))
    marker.position.set(1.5,1.2,0)
    ctx.scene.add(surface,marker)
    el.state = { read, contacts, surface, marker, rate, fence }
  },
  drawAt(ctx) {
    const { contacts, surface, marker, rate, fence } = ctx.el.state
    const seconds = ctx.clock.localFrame / ctx.clock.fps
    surface.rotation.y = seconds * rate
    const inWater = contacts.filter(x => x.event.seconds <= seconds).at(-1)?.event.kind === 'enter'
    marker.visible = inWater
    globalThis.rotationProof = { contacts, fence, visible: marker.visible, angle: surface.rotation.y }
  }
}`
)
const browser = await puppeteer.launch({
  executablePath: process.env.FRAMEGANTRY_CONTACT_CHROME,
  args: ['--no-sandbox', '--allow-file-access-from-files', '--use-gl=angle', '--use-angle=gl-egl']
})
const themeId = 'dark-grid'
try {
  for (const mode of ['moving', 'still', 'unbounded']) {
    const outDir = join(root, 'out/rotating-footprint', mode)
    mkdirSync(outDir, { recursive: true })
    const doc = {
      assemblyVersion: 'qpa/1.1.0',
      composition: { id: 'rotation-proof', width: 320, height: 240, fps: 24, durationFrames: 24, seed: 2 },
      theme: { base: themeId },
      components: [{ path: 'proof', stage: 'three', component: { id, version: '1.0.0' }, slots: { mode } }]
    }
    const { artifact } = await compileAssembly(doc, { root, outDir, themeId, theme: loadTheme(root, themeId) })
    const page = await browser.newPage()
    try {
      await page.setViewport({ width: 320, height: 240 })
      await page.goto(pathToFileURL(artifact.entry).href)
      const ready = await page.evaluate(async () => {
        try {
          await window.__ready
          return 'ok'
        } catch (e) {
          return String(e)
        }
      })
      if (mode === 'unbounded') {
        assert.match(ready, /E_CONTACT_MOTION/)
        continue
      }
      assert.equal(ready, 'ok')
      const frames = {}
      for (const f of [0, 12, 23, 12]) {
        const sample = await page.evaluate((f) => {
          window.__timelines['rotation-proof'].time(f / 24)
          return window.rotationProof
        }, f)
        const png = Buffer.from(await page.screenshot())
        assert.ok(png.length > 1000)
        if (frames[f]) assert.deepEqual(frames[f], png)
        frames[f] = png
        if (mode === 'still') {
          assert.deepEqual(sample.contacts, [])
          assert.equal(sample.angle, 0)
          assert.equal(sample.visible, false)
        } else {
          assert.equal(sample.angle, (f / 24) * Math.PI)
          assert.equal(sample.visible, f === 12)
          assert.deepEqual(sample.fence, [0, 2])
          assert.deepEqual(
            sample.contacts.map((x) => x.event.kind),
            ['enter', 'exit']
          )
          assert.deepEqual(
            sample.contacts.map((x) => x.event.relativeVelocity),
            [
              [0, 0, 1.5 * Math.PI],
              [0, 0, 1.5 * Math.PI]
            ]
          )
        }
        writeFileSync(join(outDir, f + '.png'), png)
      }
      if (mode === 'moving') assert.notDeepEqual(frames[0], frames[12])
    } finally {
      await page.close()
    }
  }
} finally {
  await browser.close()
}
