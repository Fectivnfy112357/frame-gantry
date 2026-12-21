import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { mkdirSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { compileAssembly, loadTheme } from '@framegantry/sdk'
import puppeteer from 'puppeteer-core'

const root = process.cwd()
const id = 'shot.rotating-water-proof'
const dir = join(root, 'components/shots/rotating-water-proof')
const out = join(root, 'out/rotating-water')
const themeId = 'dark-grid'
const width = 640
const height = 360
assert.ok(import.meta.resolve('@framegantry/sdk').includes('/node_modules/@framegantry/sdk/'))
mkdirSync(join(dir, 'src'), { recursive: true })
mkdirSync(out, { recursive: true })
writeFileSync(
  join(dir, 'manifest.json'),
  JSON.stringify({
    manifestVersion: '1.2.0',
    id,
    version: '1.0.0',
    granularity: 'shot',
    modality: 'three',
    inputs: [
      {
        name: 'mode',
        type: 'enum',
        enum: ['moving', 'no-subject', 'still', 'mirror-red', 'mirror-green', 'matte-red', 'matte-green'],
        required: true
      }
    ],
    children: null,
    assets: [],
    themeTokens: { consumes: ['color.accent', 'color.surface', 'color.muted'] },
    license: { source: 'self', license: 'MIT', redistributable: true },
    timing: { durationFrames: 144 },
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
    const mode = ctx.slots.mode
    const camera = { type: 'fixed', position: [2, 6, 6], lookAt: [0, 0, 0] }
    ctx.camera.position.set(...camera.position)
    ctx.camera.lookAt(...camera.lookAt)
    const mirrored = mode.startsWith('mirror')
    const marked = mirrored || mode.startsWith('matte')
    if (marked) {
      const THREE = ctx.three
      const mark = new THREE.Mesh(
        new THREE.SphereGeometry(0.36, 24, 16),
        new THREE.MeshBasicMaterial({ color: mode.endsWith('red') ? '#ff1020' : '#10ff20' })
      )
      mark.name = 'reflection-color-marker'
      mark.position.set(0, 2, -1.4)
      ctx.scene.add(mark)
    }
    const built = ctx.scene3d.buildScene({
      terrain: null, camera, lights: [], entities: [],
      sky: { kind: 'gradient', zenith: 'color.surface', horizon: 'color.muted', sun: { elevation: 32, azimuth: 40 } },
      timeline: { durationFrames: ctx.frames },
      water: {
        level: 0, size: [6, 2], color: 'color.accent', angularSpeed: 1.44, amplitude: 0, segments: 96,
        ...(mirrored ? { reflection: { kind: 'planar', id: 'water-mark', scale: 1 } } : {}),
        rotation: {
          initialYaw: Math.PI / 2, radiansPerSecond: mode === 'still' ? 0 : -1,
          stationaryPoints: mode === 'no-subject' ? [] : [{ id: 'stationary', point: [2, -0.5, 0], maxRoots: 16 }]
        }
      }
    }, { clock: ctx.clock })
    el.water = built.water
    ctx.scene.add(built.root)
  },
  drawAt({ el, clock }) {
    const water = el.water
    water.setFrame(clock)
    const seconds = clock.localFrame / clock.fps
    globalThis.waterReceipt = {
      seconds, contacts: water.rotationContacts,
      yaw: water.mesh.rotation.y,
      inDomain: water.surface.inDomain([2, 0], seconds),
      active: water.mesh.material.uniforms.uImpacts?.value.filter(p => p.z >= 0).map(p => p.toArray()) ?? []
    }
  }
}`
)
const browser = await puppeteer.launch({
  executablePath: process.env.FRAMEGANTRY_CONTACT_CHROME,
  args: ['--no-sandbox', '--allow-file-access-from-files', '--use-gl=angle', '--use-angle=gl-egl']
})
const closeTo = (value, expected) => assert.ok(Math.abs(value - expected) < 1e-12, [value, expected].join(' != '))
const stamp = (png) => createHash('sha256').update(png).digest('hex')
const compiled = new Map()
async function open(mode, fps) {
  const key = mode + '-' + fps
  const composition = 'water-' + key
  const start = fps / 2
  if (!compiled.has(key)) {
    const { artifact } = await compileAssembly(
      {
        assemblyVersion: 'qpa/1.1.0',
        composition: { id: composition, width, height, fps, durationFrames: 7 * fps, seed: 19 },
        theme: { base: themeId, overrides: { 'post.grain.amount': '0' } },
        components: [
          {
            path: 'water',
            stage: 'three',
            startFrame: start,
            durationFrames: 6 * fps,
            component: { id, version: '1.0.0' },
            slots: { mode }
          }
        ]
      },
      { root, outDir: join(out, key), themeId, theme: loadTheme(root, themeId), subframe: true }
    )
    compiled.set(key, pathToFileURL(join(dirname(artifact.entry), 'capture-pages', 'index.exposure.html')).href)
  }
  const page = await browser.newPage()
  const errors = []
  page.on('pageerror', (error) => errors.push(String(error)))
  page.on('console', (message) => {
    if (/shader error|validate_status false/i.test(message.text())) errors.push(message.text())
  })
  try {
    await page.setViewport({ width, height })
    await page.evaluateOnNewDocument(() => {
      let adapter
      Object.defineProperty(window, '__renderSdkThreeAdapter', {
        get: () => adapter,
        set(source) {
          adapter = {
            ...source,
            installThreeRuntime(win) {
              const runtime = source.installThreeRuntime(win)
              return {
                ...runtime,
                create(...args) {
                  const api = runtime.create(...args)
                  const render = api.renderer.render
                  api.renderer.render = function (scene, camera) {
                    const mark = scene.getObjectByName('reflection-color-marker')
                    if (mark && camera.isPerspectiveCamera && camera.position.y > 0) {
                      camera.updateMatrixWorld()
                      const world = mark.getWorldPosition(new window.THREE.Vector3())
                      const probe = world.setY(-world.y).project(camera)
                      window.reflectionProbe = [probe.x, probe.y]
                    }
                    return render.call(this, scene, camera)
                  }
                  return api
                }
              }
            }
          }
        }
      })
    })
    await page.goto(compiled.get(key))
    await page.evaluate(() => window.__ready)
    return {
      async sample(t) {
        const receipt = await page.evaluate(
          ([id, time]) => {
            window.__timelines[id].time(0.5 + time)
            return { ...window.waterReceipt, probe: window.reflectionProbe ?? null }
          },
          [composition, t]
        )
        assert.ok(receipt)
        closeTo(receipt.seconds, t)
        const png = await page.screenshot()
        assert.deepEqual(errors, [])
        return { receipt, hash: stamp(png), png }
      },
      async chroma({ png, receipt }) {
        assert.ok(
          receipt.probe?.every((n) => Math.abs(n) < 0.95),
          JSON.stringify(receipt.probe)
        )
        return page.evaluate(
          async ({ src, probe }) => {
            const bytes = Uint8Array.from(atob(src), (c) => c.charCodeAt(0))
            const image = await createImageBitmap(new Blob([bytes], { type: 'image/png' }))
            const canvas = new OffscreenCanvas(image.width, image.height)
            const ctx = canvas.getContext('2d')
            ctx.drawImage(image, 0, 0)
            const x = Math.round(((1 + probe[0]) * image.width) / 2)
            const y = Math.round(((1 - probe[1]) * image.height) / 2)
            const patch = ctx.getImageData(x - 3, y - 3, 7, 7).data
            let sum = 0
            for (let i = 0; i < patch.length; i += 4) sum += patch[i] - patch[i + 1]
            return sum / 49
          },
          { src: Buffer.from(png).toString('base64'), probe: receipt.probe }
        )
      },
      close: () => page.close()
    }
  } catch (error) {
    await page.close()
    throw error
  }
}
try {
  const linear = await open('moving', 24)
  const before = await linear.sample(0.5)
  const inside = await linear.sample(1.5)
  const exited = await linear.sample(2.5)
  const continued = await linear.sample(4.5)
  const repeated = await linear.sample(4.5)
  const reverse = await linear.sample(1.5)
  await linear.close()
  assert.deepEqual(reverse, inside)
  assert.deepEqual(continued, repeated)
  const contacts = continued.receipt.contacts
  const expected = [Math.PI / 3, (2 * Math.PI) / 3, (4 * Math.PI) / 3, (5 * Math.PI) / 3]
  assert.deepEqual(
    contacts.map(({ event }) => [event.kind, event.crossingIndex]),
    [
      ['enter', 0],
      ['exit', 0],
      ['enter', 1],
      ['exit', 1]
    ]
  )
  for (let i = 0; i < contacts.length; i++) {
    closeTo(contacts[i].event.seconds, expected[i])
    assert.equal(contacts[i].isInitialOverlap, false)
    assert.deepEqual(contacts[i].event.worldPoint, [2, -0.5, 0])
  }
  assert.deepEqual(
    [before, inside, exited, continued].map(({ receipt }) => receipt.inDomain),
    [false, true, false, true]
  )
  assert.deepEqual(
    [before, inside, exited, continued].map(({ receipt }) => receipt.active.length),
    [0, 1, 1, 2]
  )
  closeTo(inside.receipt.active[0][0], Math.sqrt(3))
  closeTo(inside.receipt.active[0][1], 1)
  closeTo(continued.receipt.active[0][2], 4.5 - expected[0])
  closeTo(continued.receipt.active[1][2], 4.5 - expected[2])
  assert.ok(inside.receipt.active[0][3] > 0)
  const cold = await open('moving', 24)
  assert.deepEqual(await cold.sample(4.5), continued)
  await cold.close()
  const rate = await open('moving', 60)
  assert.deepEqual(await rate.sample(4.5), continued)
  assert.deepEqual(await rate.sample(1.5), inside)
  await rate.close()
  const noContact = await open('no-subject', 24)
  assert.equal((await noContact.sample(0.5)).hash, before.hash)
  const noWave = await noContact.sample(1.5)
  assert.equal(noWave.receipt.yaw, inside.receipt.yaw)
  assert.deepEqual(noWave.receipt.active, [])
  assert.notEqual(noWave.hash, inside.hash, 'the identical rotating mesh without a contact must not paint the wave')
  await noContact.close()
  const still = await open('still', 24)
  for (const time of [0.5, 1.5, 4.5]) {
    const sample = await still.sample(time)
    assert.equal(sample.receipt.yaw, Math.PI / 2)
    assert.equal(sample.receipt.inDomain, false)
    assert.deepEqual(sample.receipt.contacts, [])
    assert.deepEqual(sample.receipt.active, [])
  }
  await still.close()
  const reflection = {}
  for (const mode of ['mirror-red', 'mirror-green', 'matte-red', 'matte-green']) {
    const proof = await open(mode, 24)
    try {
      const a = await proof.sample(1.5)
      await proof.sample(4.5)
      assert.deepEqual(await proof.sample(1.5), a)
      assert.deepEqual(a.receipt.contacts, contacts, 'reflection must not participate in world contact identity')
      assert.deepEqual(a.receipt.active, inside.receipt.active, 'reflection must not change the source-time wave')
      writeFileSync(join(out, mode + '.png'), a.png)
      writeFileSync(join(out, mode + '.json'), JSON.stringify({ probe: a.receipt.probe, hash: a.hash }))
      reflection[mode] = await proof.chroma(a)
    } finally {
      await proof.close()
    }
  }
  assert.equal(reflection['matte-red'], reflection['matte-green'], JSON.stringify(reflection))
  assert.ok(reflection['mirror-red'] - reflection['mirror-green'] > 12, JSON.stringify(reflection))
  for (const [name, result] of Object.entries({ before, inside, continued, noWave })) {
    writeFileSync(join(out, name + '.png'), result.png)
  }
  writeFileSync(
    join(out, 'receipt.json'),
    JSON.stringify(
      { expected, contacts, reflection, waveHash: inside.hash, noWaveHash: noWave.hash, continuedHash: continued.hash },
      null,
      2
    )
  )
} finally {
  await browser.close()
}
