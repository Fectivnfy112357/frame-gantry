import assert from 'node:assert/strict'
import test from 'node:test'
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { homedir } from 'node:os'
import puppeteer from 'puppeteer-core'
import { compileAssembly } from '@framegantry/compiler'
import { EXPECTED_GL_FLAGS, findCaptureBrowser } from '@framegantry/runtime'
import { engineComponentRoot, fixtureManifest, fixtureTheme } from '../helpers/engine-fixtures.ts'

test(
  'a native source-clock hinge accepts exact smooth bounds and a real spring overshoot publishes no pose',
  { timeout: 60000 },
  async () => {
    const root = process.cwd()
    const out = join(root, 'out')
    mkdirSync(out, { recursive: true })
    const project = mkdtempSync(join(out, 'mechanism-clock-'))
    const component = join(project, 'components/shots/bounded-mechanism')
    mkdirSync(join(component, 'src'), { recursive: true })
    const id = 'shot.bounded-mechanism'
    writeFileSync(join(component, 'manifest.json'), JSON.stringify(fixtureManifest(id, 'three')))
    writeFileSync(
      join(component, 'src/index.ts'),
      `export default {
    mount(el, o) {
      const T = o.three
      const body = () => new T.Mesh(new T.BoxGeometry(), new T.MeshBasicMaterial())
      const hinge = body(), slide = body()
      o.scene.add(hinge, slide)
      const upper = 1/13
      el.read = () => [hinge.matrix.toArray(), slide.matrix.toArray()]
      el.apply = o.scene3d.motion.mechanism([
        { id: 'hinge', kind: 'hinge', object: hinge, axis: [0,0,1], range: [-1,1], driver: {kind:'local', id:'angle'} },
        { id: 'slide', kind: 'slide', object: slide, axis: [1,0,0], range: [0,2], driver: {kind:'local', id:'distance'} }
      ], [
        { driver:'angle', unit:'rad', space:'parent', range:[0,upper], extrapolate:'hold', interp:'smooth',
          keys:[{at:0,value:upper},{at:30,value:upper}] },
        { driver:'distance', unit:'m', space:'parent', range:[0,1], extrapolate:'hold', interp:'spring',
          keys:[{at:0,value:0},{at:30,value:1}] }
      ]).applyAt
    },
    drawAt({ el, clock }) {
      const before = el.read()
      try {
        const receipts = el.apply(clock)
        window.mechanismSample = {clock, receipts, before, after:el.read()}
      } catch (error) {
        window.mechanismSample = {clock, error:String(error), before, after:el.read()}
      }
    }
  }`
    )
    const fps = 30
    const startFrame = 11
    const { artifact } = await compileAssembly(
      {
        assemblyVersion: 'qpa/1.1.0',
        composition: { id: 'mechanism-clock', width: 320, height: 180, fps, durationFrames: 60, seed: 7 },
        theme: { base: 'engine-fixture' },
        components: [{ path: 'machine', stage: 'three', startFrame, component: { id, version: '1.0.0' } }]
      },
      {
        root: project,
        outDir: join(project, 'capture'),
        toolchainRoot: root,
        packagedComponentRoot: engineComponentRoot,
        theme: fixtureTheme(),
        themeId: 'engine-fixture'
      }
    )
    const browser = await puppeteer.launch({
      executablePath: findCaptureBrowser(process.env, homedir()),
      args: ['--no-sandbox', '--allow-file-access-from-files', ...EXPECTED_GL_FLAGS]
    })
    try {
      const page = await browser.newPage()
      await page.setViewport({ width: 320, height: 180 })
      await page.goto(pathToFileURL(artifact.entry).href)
      await page.evaluate(() => window.__ready)
      const sample = (localFrame) =>
        page.evaluate((frame) => {
          const timeline = window.__timelines['mechanism-clock']
          window.mechanismSample = null
          timeline.time(frame / 30, true)
          timeline.eventCallback('onUpdate')()
          return window.mechanismSample
        }, startFrame + localFrame)
      for (const localFrame of [0, 6, 30, 6]) {
        const value = await sample(localFrame)
        assert.deepEqual(value.clock, {
          fps,
          instanceStartFrame: startFrame,
          localFrame,
          projectSeconds: (startFrame + localFrame) / fps,
          validFrames: 49
        })
        assert.equal(value.error, undefined)
        assert.deepEqual(value.receipts[0], { id: 'hinge', travel: 1 / 13, residual: 0 })
        assert.ok(Math.abs(value.after[0][1] - Math.sin(1 / 13)) < 1e-14)
      }
      const rejected = await sample(21)
      assert.match(rejected.error, /E_MECHANISM_TRACK.*tracks\/1\/range/)
      assert.deepEqual(rejected.after, rejected.before)
    } finally {
      await browser.close()
    }
  }
)
