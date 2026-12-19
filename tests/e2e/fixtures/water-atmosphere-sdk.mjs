import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { cpSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { compileAssembly, loadTheme } from '@framegantry/sdk'
import puppeteer from 'puppeteer-core'

const root = process.cwd()
const component = join(root, 'components/shots/scene-gorge')
const out = join(root, 'water-atmosphere-proof')
const themeId = 'dark-grid'
const width = 320
const height = 180
const theme = loadTheme(root, themeId)
assert.ok(import.meta.resolve('@framegantry/sdk').includes('/node_modules/@framegantry/sdk/'))
mkdirSync(out, { recursive: true })
cpSync(join(root, 'node_modules/@framegantry/sdk/components/shots/scene-gorge'), component, { recursive: true })
const asset = 'assets/scene.json'
const original = JSON.parse(readFileSync(join(component, asset)))
const manifest = JSON.parse(readFileSync(join(component, 'manifest.json')))
const referenceAsset = 'assets/boulder.model.json'
const referencePath = join(component, referenceAsset)
const reference = JSON.parse(readFileSync(referencePath))
reference.materials.rock.base = 'color.text'
const referenceBytes = Buffer.from(JSON.stringify(reference))
writeFileSync(referencePath, referenceBytes)
Object.assign(
  manifest.assets.find(({ path }) => path === referenceAsset),
  {
    bytes: referenceBytes.length,
    sha256: createHash('sha256').update(referenceBytes).digest('hex')
  }
)
function mountedEntity(model, id, position) {
  const declared = original.entities.find((entity) => entity.model === model)
  assert.ok(declared, 'the built-in scene must declare this model: ' + model)
  return { ...declared, id, transform: { ...declared.transform, position } }
}
const subject = mountedEntity('boulder', 'fog-reference', [0.05, 2, -3])
// The installed scene's mount contract requires both declared model assets
// in each variant. Keep these adopted outside both cameras' far ranges so
// they cannot shade or occlude the center or solid reference probes.
const auxiliarySpire = mountedEntity('spire', 'bound-spire', [1000, 1000, 0])
const auxiliaryBoulder = mountedEntity('boulder', 'bound-boulder', [-1000, 1000, 0])
const browser = await puppeteer.launch({
  executablePath: process.env.FRAMEGANTRY_CONTACT_CHROME,
  args: ['--no-sandbox', '--allow-file-access-from-files', '--use-gl=angle', '--use-angle=gl-egl']
})
async function capture(id, fog, reflection, solid = false) {
  const bytes = Buffer.from(
    JSON.stringify({
      ...original,
      entities: [auxiliarySpire, solid ? subject : auxiliaryBoulder],
      terrain: null,
      camera: {
        type: 'path',
        points: [
          [0, 8, 12],
          [0.1, 8, 12]
        ],
        lookAt: [
          [0, 0, 0],
          [0.1, 0, 0]
        ],
        ease: 'linear'
      },
      water: {
        level: 0,
        size: [48, 48],
        color: 'color.accent',
        amplitude: 0,
        angularSpeed: 1.44,
        ...(reflection ? { reflection: original.water.reflection } : {})
      },
      sky: { ...original.sky, fog }
    })
  )
  writeFileSync(join(component, asset), bytes)
  Object.assign(
    manifest.assets.find(({ path }) => path === asset),
    {
      bytes: bytes.length,
      sha256: createHash('sha256').update(bytes).digest('hex')
    }
  )
  writeFileSync(join(component, 'manifest.json'), JSON.stringify(manifest))
  const { artifact } = await compileAssembly(
    {
      assemblyVersion: 'qpa/1.1.0',
      composition: { id, width, height, fps: 24, durationFrames: 24, seed: 19 },
      theme: {
        base: themeId,
        overrides: {
          'post.grain.amount': '0',
          'color.muted': '#a83232',
          'color.surface': '#10dc70',
          'color.text': '#d0d0d0'
        }
      },
      components: [
        {
          path: 'gorge',
          stage: 'three',
          startFrame: 0,
          durationFrames: 24,
          component: { id: 'shot.scene-gorge', version: '1.0.0' },
          solve: { level: 'L1', errorBound: 0.01 }
        }
      ]
    },
    { root, outDir: join(out, id), theme, themeId }
  )
  const page = await browser.newPage()
  const errors = []
  page.on('pageerror', (e) => errors.push(String(e)))
  page.on('console', (message) => {
    if (/shader error|validate_status false/i.test(message.text())) errors.push(message.text())
  })
  try {
    await page.setViewport({ width, height })
    if (solid) {
      await page.evaluateOnNewDocument((point) => {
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
                    const draw = api.renderer.render
                    const witness = { reflected: null, direct: null, views: {} }
                    window.__fogWitness = witness
                    api.renderer.render = function (scene, camera) {
                      const target = scene.getObjectByName('entity:fog-reference')
                      if (camera.isPerspectiveCamera) {
                        const id = camera.position.y < 0 ? 'reflected' : 'direct'
                        witness.views[id] = { target: Boolean(target), position: camera.position.toArray() }
                      }
                      if (target && camera.isPerspectiveCamera) {
                        const T = window.THREE
                        camera.updateMatrixWorld()
                        const center = new T.Vector3(...point)
                        const projected = center.clone().project(camera)
                        const depth = -center.clone().applyMatrix4(camera.matrixWorldInverse).z
                        // The mirror has an oblique near plane. The world ray through
                        // this projected center is stable even though its clip-space Z is not.
                        const origin = camera.getWorldPosition(new T.Vector3())
                        const ray = new T.Raycaster(origin, center.clone().sub(origin).normalize())
                        const hit = ray.intersectObject(target, true)[0]
                        if (hit) {
                          const hitDepth = -hit.point.clone().applyMatrix4(camera.matrixWorldInverse).z
                          const record = { ndc: [projected.x, projected.y], depth, hitDepth }
                          witness[camera.position.y < 0 ? 'reflected' : 'direct'] = record
                        }
                      }
                      return draw.call(this, scene, camera)
                    }
                    return api
                  }
                }
              }
            }
          }
        })
      }, subject.transform.position)
    }
    await page.goto(pathToFileURL(artifact.entry).href)
    await page.evaluate(async (name) => {
      await window.__ready
      window.__timelines[name].time(0.5)
    }, id)
    const png = Buffer.from(await page.screenshot())
    writeFileSync(join(out, id + '.png'), png)
    const geometry = solid ? await page.evaluate(() => window.__fogWitness) : null
    const color = await page.evaluate(
      async ({ source, width, height, direct }) => {
        const bytes = Uint8Array.from(atob(source), (c) => c.charCodeAt(0))
        const image = await createImageBitmap(new Blob([bytes], { type: 'image/png' }))
        const ctx = new OffscreenCanvas(width, height).getContext('2d')
        ctx.drawImage(image, 0, 0)
        image.close()
        // Fixed center ROI looks directly at empty, flat water (no other geometry).
        function roi(x, y) {
          const data = ctx.getImageData(Math.floor(x) - 4, Math.floor(y) - 4, 8, 8).data
          return [0, 1, 2].map((channel) => data.reduce((a, v, i) => a + (i % 4 === channel ? v : 0), 0) / 64)
        }
        const water = roi(width / 2, height / 2)
        if (!direct) return water
        const [x, y] = direct.ndc
        return { water, solid: roi(((x + 1) * width) / 2, ((1 - y) * height) / 2) }
      },
      { source: png.toString('base64'), width, height, direct: geometry?.direct }
    )
    assert.deepEqual(errors, [])
    return solid ? { ...color, geometry } : color
  } finally {
    await page.close()
  }
}
try {
  const clear = await capture('clear-water', undefined, false)
  const beyond = await capture('beyond-fog-water', { kind: 'linear', color: 'color.muted', near: 40, far: 80 }, false)
  const fog = { kind: 'linear', color: 'color.muted', near: 0, far: 2 }
  const dense = await capture('dense-fog-water', fog, false)
  const exp = await capture('exp-fog-water', { kind: 'exp', color: 'color.muted', density: 5 }, false)
  const reflected = await capture('dense-fog-reflected-water', fog, true)
  assert.deepEqual(beyond, clear, 'zero extinction preserves water pixels')
  assert.ok(
    dense[0] - dense[2] > 20 && Math.abs(dense[2] - clear[2]) > 20,
    'full extinction produces the authored red haze'
  )
  assert.deepEqual(exp, dense, 'dense exponential and linear fog converge to the same atmosphere')
  assert.ok(reflected[1] > dense[1] + 3, 'the green sky in the already rendered mirror is not re-fogged to red')
  const solidClear = await capture('clear-neutral-reflection', undefined, true, true)
  const splitFog = { kind: 'linear', color: 'color.muted', near: 16, far: 17 }
  const solidSplit = await capture('fog-between-neutral-view-depths', splitFog, true, true)
  for (const result of [solidClear, solidSplit]) {
    const { direct, reflected } = result.geometry
    assert.ok(
      direct && reflected,
      'both real views must intersect the neutral mesh: ' + JSON.stringify(result.geometry)
    )
    assert.ok(direct.hitDepth < splitFog.near && reflected.hitDepth > splitFog.far, JSON.stringify(result.geometry))
    assert.ok(Math.abs(reflected.ndc[0]) < 0.01 && Math.abs(reflected.ndc[1]) < 0.01)
  }
  assert.deepEqual(solidSplit.solid, solidClear.solid, 'the nearer primary view of the same object remains clear')
  assert.ok(
    solidSplit.water[0] - solidSplit.water[1] > solidClear.water[0] - solidClear.water[1] + 8,
    'the captured water shows the neutral object already fogged at the deeper mirror-camera depth'
  )
  console.log(JSON.stringify({ clear, beyond, dense, exp, reflected, solidClear, solidSplit }))
} finally {
  await browser.close()
  rmSync(component, { recursive: true, force: true })
}
