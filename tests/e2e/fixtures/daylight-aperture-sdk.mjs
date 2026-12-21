import assert from 'node:assert/strict'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { compileAssembly, loadTheme } from '@framegantry/sdk'
import puppeteer from 'puppeteer-core'

const root = process.cwd()
assert.ok(import.meta.resolve('@framegantry/sdk').includes('/node_modules/@framegantry/sdk/'))
const id = 'shot.daylight-aperture-proof'
const dir = 'components/shots/daylight-aperture-proof'
const modes = [
  'east',
  'west',
  'unbounded-east',
  'unbounded-west',
  'miss',
  'empty-opening',
  'empty-receiver',
  'no-mounted-receiver',
  'bounds-only-receiver',
  'no-lit-receiver',
  'foreign-private-shadow',
  'unbounded-private-shadow'
]
mkdirSync(join(dir, 'src'), { recursive: true })
writeFileSync(
  join(dir, 'manifest.json'),
  JSON.stringify({
    manifestVersion: '1.2.0',
    id,
    version: '1.0.0',
    granularity: 'shot',
    modality: 'three',
    inputs: [{ name: 'mode', type: 'enum', enum: modes, required: true }],
    children: null,
    assets: [],
    themeTokens: { consumes: ['color.text', 'color.surface', 'color.muted'] },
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
    const T = ctx.three, mode = ctx.slots.mode
    const camera = {type:'fixed',position:[0,5,0.05],lookAt:[0,0,0],fov:50}
    const scene = ctx.scene3d.buildScene({
      terrain:null, entities:[], camera,
      sky:{kind:'gradient',zenith:'color.surface',horizon:'color.muted',
        sun:{elevation:Math.atan(2)*180/Math.PI,azimuth:mode.endsWith('west')?90:-90}},
      timeline:{durationFrames:ctx.frames},
      lights:[{ id:'sun', type:'sun', ...(mode.startsWith('unbounded-')?{}:{daylight:{
        opening:{min:[-.35,2,-.5],max:[mode==='empty-opening'?-.35:.35,2,.5]},
        receiver:mode==='miss'?{min:[1.6,0,-1],max:[2.5,0,1],normal:[0,1,0]}:
          {min:[-2.6,0,-1.65],max:[2.6,0,mode==='empty-receiver'?-1.65:1.65],normal:[0,1,0]}
      }})}]
    },{clock:ctx.clock})
    const plane = new T.Mesh(new T.PlaneGeometry(mode==='no-lit-receiver'?.2:5.2,3.3),ctx.material('color.text'))
    plane.rotation.x = mode==='bounds-only-receiver'?0:-Math.PI/2
    if (mode==='no-lit-receiver') plane.position.x=-1
    plane.receiveShadow = mode !== 'no-mounted-receiver'
    scene.root.add(plane)
    if (mode.endsWith('private-shadow')) {
      const occluder = new T.Mesh(new T.BoxGeometry(.25,.15,.25),ctx.material('color.text'))
      occluder.position.set(.5,1,0)
      occluder.layers.set(31)
      occluder.castShadow = true
      scene.root.add(occluder)
    }
    scene.sky.mesh.visible = false
    ctx.scene.add(scene.root)
    ctx.camera.position.set(...camera.position)
    ctx.camera.lookAt(...camera.lookAt)
    ctx.camera.fov = camera.fov
    ctx.camera.updateProjectionMatrix()
    ctx.camera.updateMatrixWorld()
    globalThis.daylightPoints = [-1,0,1].map(x => new T.Vector3(x,0,0).project(ctx.camera).toArray())
  },
  drawAt() {}
}`
)
const width = 320
const height = 240
const themeId = 'dark-grid'
const browser = await puppeteer.launch({
  executablePath: process.env.FRAMEGANTRY_CONTACT_CHROME,
  args: ['--no-sandbox', '--allow-file-access-from-files', '--use-gl=angle', '--use-angle=gl-egl']
})
const readings = {}
try {
  for (const mode of modes) {
    const outDir = join(root, 'out/daylight-aperture', mode)
    const page = await browser.newPage()
    const graphics = []
    page.on('console', (event) => {
      const prefix = '__renderSdk:graphics '
      if (event.text().startsWith(prefix)) graphics.push(JSON.parse(event.text().slice(prefix.length)))
    })
    try {
      const { artifact } = await compileAssembly(
        {
          assemblyVersion: 'qpa/1.1.0',
          composition: { id: 'daylight-proof', width, height, fps: 24, durationFrames: 24, seed: 2 },
          theme: { base: themeId, overrides: { 'post.grain.amount': '0', 'light.key.intensity': '2' } },
          components: [{ path: 'proof', stage: 'three', component: { id, version: '1.0.0' }, slots: { mode } }]
        },
        { root, outDir, themeId, theme: loadTheme(root, themeId) }
      )
      await page.setViewport({ width, height })
      await page.goto(pathToFileURL(artifact.entry).href)
      const ready = await page.evaluate(async () => {
        try {
          await globalThis.__ready
          globalThis.__timelines['daylight-proof'].time(0)
          return 'ok'
        } catch (error) {
          return String(error)
        }
      })
      if (mode === 'miss') {
        assert.match(ready, /E_DOMAIN_DAYLIGHT_COVERAGE/)
        continue
      }
      if (mode === 'empty-opening') {
        assert.match(ready, /E_DOMAIN_DAYLIGHT_APERTURE/)
        continue
      }
      if (['empty-receiver', 'no-mounted-receiver', 'bounds-only-receiver', 'no-lit-receiver'].includes(mode)) {
        assert.match(ready, /E_DOMAIN_DAYLIGHT_RECEIVER/)
        continue
      }
      if (mode === 'foreign-private-shadow') {
        assert.match(ready, /E_DOMAIN_DAYLIGHT_SHADOW.*foreign draw/)
        continue
      }
      assert.equal(ready, 'ok')
      assert.ok(graphics.length)
      if (process.env.FRAMEGANTRY_REQUIRE_HARDWARE_GPU === '1')
        assert.ok(
          graphics.every(
            ({ renderer }) => renderer && !/SwiftShader|llvmpipe|softpipe|Software Rasterizer/i.test(renderer)
          )
        )
      if (mode === 'east') console.log('daylight renderer', JSON.stringify(graphics))
      const png = Buffer.from(await page.screenshot())
      writeFileSync(join(outDir, 'frame.png'), png)
      const pixels = await page.evaluate(
        async ({ png, width, height }) => {
          const image = new Image()
          image.src = 'data:image/png;base64,' + png
          await image.decode()
          const canvas = new OffscreenCanvas(width, height)
          const ctx = canvas.getContext('2d')
          ctx.drawImage(image, 0, 0)
          return globalThis.daylightPoints.map(([x, y]) => {
            const row = Math.floor((0.5 - y / 2) * height)
            const col = Math.floor((0.5 + x / 2) * width)
            const colors = ctx.getImageData(col - 2, row - 2, 5, 5).data
            let light = 0
            for (let i = 0; i < colors.length; i += 4) light += colors[i] + colors[i + 1] + colors[i + 2]
            return light / 75
          })
        },
        { png: png.toString('base64'), width, height }
      )
      console.log('daylight', mode, pixels)
      readings[mode] = pixels
      const [left, center, right] = pixels
      if (mode === 'east') assert.ok(right > left + 20 && right > center + 20, `east: ${pixels}`)
      if (mode === 'west') assert.ok(left > right + 20 && left > center + 20, `west: ${pixels}`)
      if (mode.startsWith('unbounded-'))
        assert.ok(
          pixels.every((probe) => probe > 100),
          `unbounded: ${pixels}`
        )
    } finally {
      await page.close()
    }
  }
  for (const [mode, lit] of [
    ['east', 2],
    ['west', 0]
  ]) {
    const baseline = readings['unbounded-' + mode]
    assert.ok(Math.abs(readings[mode][lit] - baseline[lit]) < 2, 'the opening preserves the original direct light')
    for (const probe of [0, 1, 2].filter((index) => index !== lit)) {
      assert.ok(baseline[probe] - readings[mode][probe] > 30, 'the aperture blocks only the excluded solar rays')
    }
  }
} finally {
  await browser.close()
}
