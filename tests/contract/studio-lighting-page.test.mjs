import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { homedir } from 'node:os'
import test from 'node:test'
import { compileAssembly } from '@framegantry/compiler'
import { EXPECTED_GL_FLAGS, findCaptureBrowser } from '@framegantry/runtime'
import { engineComponentRoot, fixtureManifest, fixtureTheme } from '../helpers/engine-fixtures.ts'
import puppeteer from 'puppeteer-core'

const root = process.cwd()
mkdirSync(join(root, 'out'), { recursive: true })
const project = mkdtempSync(join(root, 'out/engine-studio-'))
const component = join(project, 'components/shots/studio-lighting-proof')
const out = join(project, 'frames')
const id = 'shot.studio-lighting-proof'
const modes = [
  'all',
  'no-fill',
  'no-rim',
  'key-east',
  'key-west',
  'no-shadow',
  'layer-two',
  'bad-range',
  'foreign',
  'manual',
  'empty'
]
const width = 360
const height = 240
const themeId = 'dark-grid'
mkdirSync(join(component, 'src'), { recursive: true })
const manifest = fixtureManifest(id, 'three', ['color.text', 'color.muted'])
manifest.inputs = [{ name: 'mode', type: 'enum', enum: modes, required: true }]
writeFileSync(join(component, 'manifest.json'), JSON.stringify(manifest))
writeFileSync(
  join(component, 'src/index.ts'),
  `
export default {
  mount(el, opts) {
    const T = opts.three
    const mode = opts.slots.mode
    const subject = new T.Mesh(new T.SphereGeometry(0.77, 48, 32), opts.material('color.text'))
    subject.name = 'studio-target'
    subject.castShadow = mode !== 'no-shadow'
    if (mode !== 'foreign') opts.scene.add(subject)
    if (mode === 'empty') subject.geometry.setDrawRange(0, 0)
    const floor = new T.Mesh(new T.PlaneGeometry(8, 8), opts.material('color.muted'))
    floor.rotation.x = -Math.PI / 2
    floor.position.y = -1.05
    floor.receiveShadow = true
    opts.scene.add(floor)
    const mirror = new T.Mesh(new T.PlaneGeometry(2.8, 2))
    mirror.position.set(0, 0.4, -2.6)
    opts.scene.add(mirror)
    opts.planarReflection({ id: 'studio-mirror', surface: mirror, normal: [0,0,1] })
    mirror.material.dispose()
    mirror.material = opts.shader({
      fragment: 'uniform sampler2D uMirror; void main(){gl_FragColor=vec4(texture2D(uMirror,vec2(0.5)).rgb,1.0);}',
      uniforms: { uMirror: { source: 'pass.color', pass: 'studio-mirror', type: 'sampler2D' } }
    })
    opts.camera.position.set(0, 1.8, 6)
    opts.camera.lookAt(0, 0, 0)
    const ambient = opts.light('ambient')
    if (mode === 'layer-two')
      for (const object of [subject, floor, mirror, ambient, opts.camera]) object.layers.set(2)
    if (mode === 'manual') opts.light('fill')
    const keyOnly = mode.startsWith('key-')
    opts.studioLighting({
      subject,
      keyDirection: [mode === 'key-west' ? -3 : 3, 2, 1],
      sourceRange: mode === 'bad-range' ? [0, 0.2] : [2, 5],
      fillRatio: mode === 'no-fill' || keyOnly ? 0 : 0.48,
      rimRatio: mode === 'no-rim' || keyOnly ? 0 : 0.55
    })
    el.subject = subject
  },
  drawAt({el, clock}) {
    el.subject.position.x = 2 * clock.localFrame / clock.fps - 0.6
  }
}`
)

test(
  'native studio lighting preserves role separation, mirrors and actual draw layers',
  { timeout: 100_000 },
  async () => {
    const browser = await puppeteer.launch({
      executablePath: findCaptureBrowser(process.env, homedir()),
      args: ['--no-sandbox', '--allow-file-access-from-files', ...EXPECTED_GL_FLAGS]
    })

    async function open(mode) {
      const page = await browser.newPage()
      const outDir = join(out, mode)
      const graphics = []
      const errors = []
      page.on('pageerror', (e) => errors.push(String(e)))
      page.on('console', (event) => {
        const text = event.text(),
          prefix = '__renderSdk:graphics '
        if (text.startsWith(prefix)) graphics.push(JSON.parse(text.slice(prefix.length)))
        if (/shader error|validate_status false/i.test(text)) errors.push(text)
      })
      try {
        const { artifact } = await compileAssembly(
          {
            assemblyVersion: 'qpa/1.1.0',
            composition: { id: 'studio-proof', width, height, fps: 24, durationFrames: 24, seed: 2 },
            theme: {
              base: themeId,
              overrides: {
                'post.grain.amount': '0',
                'post.bloom.strength': '0',
                'light.ambient.intensity': '0.11',
                'light.key.intensity': '1.15',
                'light.key.color': '#ffffff',
                'light.fill.color': '#ffffff',
                'color.text': '#909090'
              }
            },
            components: [
              {
                path: 'proof',
                stage: 'three',
                component: { id, version: '1.0.0' },
                durationFrames: 24,
                slots: { mode }
              }
            ]
          },
          {
            root: project,
            outDir,
            toolchainRoot: root,
            packagedComponentRoot: engineComponentRoot,
            themeId,
            theme: fixtureTheme(themeId)
          }
        )
        await page.setViewport({ width, height })
        await page.evaluateOnNewDocument(() => {
          let adapter
          window.studioViews = {}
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
                        const value = render.call(this, scene, camera)
                        const lights = scene.children.filter(
                          (o) => o.isDirectionalLight && o.name.startsWith('studio:')
                        )
                        if (!lights.length || !camera.isPerspectiveCamera) return value
                        const T = window.THREE
                        const kind = camera.position.z < 0 ? 'mirror' : 'main'
                        const key = lights.find((o) => o.name === 'studio:key')
                        const target = key.target.position
                        const probes = [
                          [-0.1, -0.05, 0.994],
                          [-0.84, 0.15, 0.52],
                          [0.84, 0.15, 0.52]
                        ].map((v) => {
                          const p = new T.Vector3(...v).normalize().applyQuaternion(camera.quaternion)
                          p.multiplyScalar(0.77).add(target).project(camera)
                          return p.toArray().slice(0, 2)
                        })
                        const ray = key.position.clone().sub(target).normalize()
                        const receiver = target.clone().addScaledVector(ray, -(target.y + 1.05) / ray.y)
                        probes.push(receiver.clone().project(camera).toArray().slice(0, 2))
                        const shadow = key.shadow.map
                          ? [
                              target.clone().project(key.shadow.camera).toArray(),
                              receiver.project(key.shadow.camera).toArray()
                            ]
                          : undefined
                        window.studioViews[kind] = {
                          probes,
                          shadow,
                          lights: lights.map((o) => ({
                            role: o.name.slice('studio:'.length),
                            intensity: o.intensity,
                            layerMask: o.layers.mask,
                            position: o.position.toArray(),
                            target: o.target.position.toArray()
                          }))
                        }
                        return value
                      }
                      return api
                    }
                  }
                }
              }
            }
          })
        })
        await page.goto(pathToFileURL(artifact.entry).href)
        const ready = await page.evaluate(async () => {
          try {
            await window.__ready
            window.__timelines['studio-proof'].time(0)
            return 'ok'
          } catch (error) {
            return String(error)
          }
        })
        return {
          ready,
          graphics,
          errors,
          async sample(seconds) {
            const views = await page.evaluate((time) => {
              window.studioViews = {}
              window.__timelines['studio-proof'].time(time)
              return window.studioViews
            }, seconds)
            assert.ok(views.main, 'no real main camera drew the studio rig')
            const png = Buffer.from(await page.screenshot())
            const pixels = await page.evaluate(
              async ({ base64, probes }) => {
                const image = new Image()
                image.src = 'data:image/png;base64,' + base64
                await image.decode()
                const canvas = new OffscreenCanvas(image.width, image.height)
                const ctx = canvas.getContext('2d')
                ctx.drawImage(image, 0, 0)
                return probes.map(([x, y]) => {
                  const col = Math.floor((0.5 + x / 2) * image.width)
                  const row = Math.floor((0.5 - y / 2) * image.height)
                  const colors = ctx.getImageData(col - 2, row - 2, 5, 5).data
                  let light = 0
                  for (let i = 0; i < colors.length; i += 4) light += colors[i] + colors[i + 1] + colors[i + 2]
                  return light / 75
                })
              },
              { base64: png.toString('base64'), probes: views.main.probes }
            )
            return { views, pixels, png }
          },
          close: () => page.close()
        }
      } catch (error) {
        await page.close()
        throw error
      }
    }

    const samples = {}
    try {
      for (const [mode, reason] of Object.entries({
        'bad-range': /E_DOMAIN_STUDIO_RANGE/,
        foreign: /E_DOMAIN_STUDIO_SUBJECT/,
        manual: /E_DOMAIN_STUDIO_INTENT/,
        empty: /E_DOMAIN_STUDIO_SUBJECT/
      })) {
        const page = await open(mode)
        try {
          assert.match(page.ready, reason)
        } finally {
          await page.close()
        }
      }
      for (const mode of ['all', 'no-fill', 'no-rim', 'key-east', 'key-west', 'no-shadow', 'layer-two']) {
        const page = await open(mode)
        try {
          assert.equal(page.ready, 'ok')
          const early = await page.sample(0.25)
          const late = await page.sample(0.75)
          const reverse = await page.sample(0.25)
          assert.deepEqual(reverse, early)
          assert.deepEqual(page.errors, [])
          assert.ok(page.graphics.length)
          if (process.env.FRAMEGANTRY_REQUIRE_HARDWARE_GPU === '1')
            assert.ok(
              page.graphics.every(
                ({ renderer }) => renderer && !/SwiftShader|llvmpipe|softpipe|Software Rasterizer/i.test(renderer)
              )
            )
          {
            assert.deepEqual(
              early.views.main.lights,
              early.views.mirror.lights,
              'mirror must use the committed main-view lights'
            )
            for (const sample of [early, late]) {
              if (mode === 'no-shadow') assert.equal(sample.views.main.shadow, undefined)
              else
                assert.ok(
                  sample.views.main.shadow?.flat().every((n) => Math.abs(n) < 1),
                  'moving caster and receiver must stay inside shadow camera'
                )
            }
            assert.ok(Math.abs(late.views.main.lights[0].target[0] - early.views.main.lights[0].target[0] - 1) < 1e-12)
          }
          const roles = early.views.main.lights.map(({ role }) => role)
          if (mode === 'layer-two') assert.ok(early.views.main.lights.every(({ layerMask }) => layerMask === 1 << 2))
          assert.deepEqual(
            roles,
            mode.startsWith('key-')
              ? ['key']
              : ['key', ...(mode === 'no-fill' ? [] : ['fill']), ...(mode === 'no-rim' ? [] : ['rim'])]
          )
          samples[mode] = {
            shown: early.views.main.lights,
            pixels: early.pixels,
            latePixels: late.pixels,
            graphics: page.graphics
          }
          writeFileSync(join(out, mode + '.png'), early.png)
        } finally {
          await page.close()
        }
      }
      writeFileSync(join(out, 'receipt.json'), JSON.stringify(samples, null, 2))
      const all = samples.all.pixels,
        noFill = samples['no-fill'].pixels,
        noRim = samples['no-rim'].pixels
      assert.ok(
        all[0] - noFill[0] > 12,
        'removing fill must darken the central shadow-side patch: ' + JSON.stringify({ all, noFill })
      )
      assert.ok(all[1] - noRim[1] > 10, 'removing rim must darken the left edge: ' + JSON.stringify({ all, noRim }))
      assert.ok(Math.abs(all[2] - noRim[2]) < 3, 'rim must not affect the opposite edge')
      const east = samples['key-east'].pixels,
        west = samples['key-west'].pixels
      assert.ok(
        east[2] > east[1] + 25 && west[1] > west[2] + 25,
        'reversing the isolated key must reverse the stronger visible edge: ' + JSON.stringify({ east, west })
      )
      assert.ok(
        samples['no-shadow'].pixels[3] - all[3] > 8 &&
          samples['no-shadow'].latePixels[3] - samples.all.latePixels[3] > 8,
        'a real shadow must follow the moving subject in the final capture: ' +
          JSON.stringify([
            all[3],
            samples['no-shadow'].pixels[3],
            samples.all.latePixels[3],
            samples['no-shadow'].latePixels[3]
          ])
      )
      assert.deepEqual(
        samples['layer-two'].pixels,
        all,
        'reassigning the adopted public camera layer must preserve output'
      )
      assert.deepEqual(samples['layer-two'].latePixels, samples.all.latePixels)
      console.log('studio', JSON.stringify(samples))
    } finally {
      await browser.close()
    }
  }
)
