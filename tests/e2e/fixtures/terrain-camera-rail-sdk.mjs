import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { cpSync, readFileSync, mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { compileAssembly, loadTheme } from '@framegantry/sdk'
import puppeteer from 'puppeteer-core'

const root = process.cwd()
const out = join(root, 'terrain-camera-proof')
const component = join(root, 'components/shots/scene-gorge')
cpSync(join(root, 'node_modules/@framegantry/sdk/components/shots/scene-gorge'), component, { recursive: true })
const asset = 'assets/scene.json'
const assetPath = join(component, asset)
const manifestPath = join(component, 'manifest.json')
const originalAsset = readFileSync(assetPath)
const originalManifest = readFileSync(manifestPath)
const scene = JSON.parse(originalAsset)
const manifest = JSON.parse(originalManifest)
const themeId = 'dark-grid'
const width = 480
const height = 270
const theme = loadTheme(root, themeId)
const rail = {
  curve: [
    [-8, -100, 0],
    [0, -100, 0],
    [0, -100, 8]
  ],
  ground: 'terrain',
  metric: 'local',
  clearance: 1.25,
  roll: 30
}
assert.ok(import.meta.resolve('@framegantry/sdk').includes('/node_modules/@framegantry/sdk/'))
mkdirSync(out, { recursive: true })
function writeScene(value) {
  const bytes = Buffer.from(JSON.stringify(value))
  writeFileSync(assetPath, bytes)
  Object.assign(
    manifest.assets.find(({ path }) => path === asset),
    {
      bytes: bytes.length,
      sha256: createHash('sha256').update(bytes).digest('hex')
    }
  )
  writeFileSync(manifestPath, JSON.stringify(manifest))
}
const browser = await puppeteer.launch({
  executablePath: process.env.FRAMEGANTRY_CONTACT_CHROME,
  args: ['--no-sandbox', '--allow-file-access-from-files', '--use-gl=angle', '--use-angle=gl-egl']
})
async function withScene(name, fps, camera, inspect, curves) {
  writeScene({ ...scene, water: null, camera, ...(curves ? { curves } : {}) })
  const id = name + '-' + fps
  const { artifact } = await compileAssembly(
    {
      assemblyVersion: 'qpa/1.1.0',
      composition: { id, width, height, fps, durationFrames: fps * 2, seed: 19 },
      theme: { base: themeId, overrides: { 'post.grain.amount': '0' } },
      components: [
        {
          path: 'gorge',
          stage: 'three',
          startFrame: fps / 2,
          durationFrames: fps + 1,
          component: { id: 'shot.scene-gorge', version: '1.0.0' },
          solve: { level: 'L1', errorBound: 0.01 }
        }
      ]
    },
    { root, outDir: join(out, id), theme, themeId, subframe: true }
  )
  const page = await browser.newPage()
  const consoleMessages = []
  page.on('console', (message) => consoleMessages.push(message.text()))
  page.on('pageerror', (error) => consoleMessages.push(String(error)))
  try {
    await page.setViewport({ width, height })
    await page.evaluateOnNewDocument(() => {
      let module
      Object.defineProperty(window, '__rc_0', {
        get: () => module,
        set(value) {
          const component = value.default
          module = {
            ...value,
            default: {
              ...component,
              mount(el, opts, built) {
                component.mount(el, opts, built)
                opts.onBeforePaintFromView(({ position, clip }) => {
                  const T = opts.three
                  const m = new T.Matrix4().fromArray(clip.inverseWorld).invert()
                  const direction = new T.Vector3(0, 0, -1).transformDirection(m)
                  const up = new T.Vector3(0, 1, 0).transformDirection(m)
                  const root = built.terrain.mesh
                  const ray = new T.Raycaster(new T.Vector3(position.x, 100, position.z), new T.Vector3(0, -1, 0))
                  const hit = ray.intersectObject(root, false)[0]
                  window.__railWitness = {
                    position: [position.x, position.y, position.z],
                    direction: direction.toArray(),
                    up: up.toArray(),
                    ground: hit?.point.y ?? null
                  }
                })
              }
            }
          }
        }
      })
    })
    await page.goto(pathToFileURL(join(dirname(artifact.entry), 'capture-pages', 'index.exposure.html')).href)
    await page.evaluate(() => window.__ready).catch((error) => consoleMessages.push(String(error)))
    async function sample(seconds) {
      const witness = await page.evaluate(
        (id, t) => {
          window.__railWitness = null
          window.__timelines[id].time(t + 0.5)
          return window.__railWitness
        },
        id,
        seconds
      )
      return { witness, png: await page.screenshot() }
    }
    await inspect(sample, consoleMessages)
  } finally {
    await page.close()
  }
}
function close(actual, expected) {
  assert.equal(actual.length, expected.length)
  actual.forEach((x, i) => assert.ok(Math.abs(x - expected[i]) < 1e-9, JSON.stringify({ actual, expected })))
}
try {
  let common
  for (const fps of [24, 60]) {
    await withScene('valid', fps, { type: 'path', ease: 'linear', rail }, async (sample) => {
      const early = await sample(0.375)
      assert.ok(early.witness && early.witness.ground !== null)
      const { position, direction, up, ground } = early.witness
      close(position, [-2, ground + 1.25, 0])
      close(direction, [1, 0, 0])
      close(up, [0, Math.sqrt(3) / 2, -0.5])
      const later = await sample(0.75)
      assert.notEqual(ground, later.witness.ground)
      close(later.witness.position, [0, later.witness.ground + 1.25, 4])
      close(later.witness.direction, [0, 0, 1])
      const repeated = await sample(0.375)
      assert.deepEqual(repeated.witness, early.witness)
      assert.deepEqual(repeated.png, early.png)
      if (common) {
        close(common.witness.position, position)
        assert.deepEqual(common.png, early.png)
      }
      common = early
    })
  }
  const namedPoints = [
    [-4, -100, 0],
    [0, -100, 0],
    [0, -100, 3]
  ]
  const { curve: _inline, ...railSettings } = rail
  const named = { type: 'path', ease: 'linear', rail: { ...railSettings, curveId: 'ridge' } }
  const namedCurves = [{ id: 'ridge', points: namedPoints, closed: true }]
  let latter
  await withScene(
    'named-closed',
    24,
    named,
    async (sample) => {
      const start = await sample(0)
      assert.ok(start.witness && start.witness.ground !== null)
      const end = await sample(1)
      assert.deepEqual(end.witness, start.witness)
      latter = await sample(0.75)
      close(latter.witness.position, [-1.6, latter.witness.ground + rail.clearance, 1.8])
      close(latter.witness.direction, [-0.8, 0, -0.6])
      await sample(0.25)
      const returned = await sample(0.75)
      assert.deepEqual(returned.witness, latter.witness)
      assert.deepEqual(returned.png, latter.png)
    },
    namedCurves
  )
  await withScene(
    'named-selected',
    60,
    { ...named, rail: { ...named.rail, from: 0.25, to: 0.75 } },
    async (sample) => {
      const end = await sample(1)
      close(end.witness.position, latter.witness.position)
      close(end.witness.direction, latter.witness.direction)
    },
    namedCurves
  )
  let hard
  for (const tension of [1, 0])
    await withScene(
      'named-tension-' + tension,
      24,
      named,
      async (sample) => {
        const first = await sample(0.35)
        assert.ok(first.witness)
        // Revisit after painting a different frame; a duplicate time can reuse
        // the existing paint and must not be required to emit a fresh witness.
        await sample(0.6)
        const returned = await sample(0.35)
        assert.deepEqual(returned.witness, first.witness)
        assert.deepEqual(returned.png, first.png)
        if (hard) assert.notDeepEqual(first.witness.position, hard.witness.position)
        hard = first
      },
      [{ ...namedCurves[0], tension }]
    )
  await withScene(
    'vertical-join',
    24,
    {
      type: 'path',
      ease: 'linear',
      rail: {
        ...rail,
        metric: 'world',
        curve: [
          [-2, 0, 0],
          [0, 0, 0],
          [0, 2, 0],
          [0, 2, 2]
        ]
      }
    },
    async (sample) => {
      const cold = await sample(0.5)
      close(cold.witness.direction, [0, 0, 1])
      const inbound = await sample(5 / 12)
      close(inbound.witness.direction, [1, 0, 0])
      await sample(0.9)
      assert.deepEqual((await sample(0.5)).png, cold.png)
    }
  )
  await withScene(
    'no-heading',
    24,
    {
      type: 'path',
      ease: 'linear',
      rail: {
        ...rail,
        curve: [
          [0, 0, 0],
          [0, 2, 0]
        ]
      }
    },
    async (sample, errors) => {
      await sample(0.5).catch((error) => errors.push(String(error)))
      assert.match(errors.join('\n'), /E_DOMAIN_CAMERA_PATH_DEGENERATE/)
    }
  )
  await withScene(
    'outside',
    24,
    {
      type: 'path',
      ease: 'linear',
      rail: {
        ...rail,
        curve: [
          [70, -100, 0],
          [72, -100, 0]
        ]
      }
    },
    async (sample, errors) => {
      await sample(0.375).catch((error) => errors.push(String(error)))
      assert.match(errors.join('\n'), /E_DOMAIN_CAMERA_PATH_GROUND/)
    }
  )
  console.log(
    JSON.stringify({ clearedAtSameSourceTime: true, roll: 30, seekByteIdentity: true, noGroundRefused: true })
  )
} finally {
  await browser.close()
  rmSync(component, { recursive: true, force: true })
}
