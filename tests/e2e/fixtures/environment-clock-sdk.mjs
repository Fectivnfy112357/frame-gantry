import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { mkdirSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { compileAssembly, loadTheme } from '@framegantry/sdk'
import puppeteer from 'puppeteer-core'

const root = process.cwd()
const out = join(root, 'environment-proof')
const width = 640
const height = 360
const themeId = 'dark-grid'
const theme = loadTheme(root, themeId)
assert.ok(import.meta.resolve('@framegantry/sdk').includes('/node_modules/@framegantry/sdk/'))
mkdirSync(out, { recursive: true })
const browser = await puppeteer.launch({
  executablePath: process.env.FRAMEGANTRY_CONTACT_CHROME,
  args: ['--no-sandbox', '--allow-file-access-from-files', '--use-gl=angle', '--use-angle=gl-egl']
})
const evidence = []
try {
  for (const kind of ['water-surface', 'sky-environment']) {
    let common
    for (const fps of [24, 30, 60, 120]) {
      const id = 'clock-' + kind + '-' + fps
      const start = fps / 2
      const { artifact } = await compileAssembly(
        {
          assemblyVersion: 'qpa/1.1.0',
          composition: { id, width, height, fps, durationFrames: fps * 2, seed: 19 },
          // Grain belongs to presentation and is keyed by the output frame.
          // Disable it here to isolate water/sky evolution in the pixel comparison.
          theme: { base: themeId, overrides: { 'post.grain.amount': '0' } },
          components: [
            {
              path: 'subject',
              stage: 'three',
              startFrame: start,
              durationFrames: fps,
              component: { id: 'shot.' + kind, version: '1.0.0' }
            }
          ]
        },
        { root, outDir: join(out, id), theme, themeId, subframe: true }
      )
      const page = await browser.newPage()
      try {
        await page.setViewport({ width, height })
        await page.evaluateOnNewDocument((kind) => {
          // Read the original mounted component after its real draw; this
          // witness neither reimplements sampling nor replaces the renderer.
          let module
          Object.defineProperty(window, '__rc_0', {
            get: () => module,
            set(value) {
              const component = value.default
              module = {
                ...value,
                default: {
                  ...component,
                  drawAt(ctx) {
                    component.drawAt(ctx)
                    const state = kind === 'water-surface' ? ctx.el.__water : ctx.el.__sky
                    const positions =
                      kind === 'water-surface'
                        ? [...state.crests.map((crest) => crest.position.toArray()), state.buoy.position.toArray()]
                        : [...state.clouds.map(({ mesh }) => mesh.position.toArray()), state.sun.position.toArray()]
                    window.__environmentReceipt = { frame: ctx.clock.localFrame, positions }
                  }
                }
              }
            }
          })
        }, kind)
        await page.goto(pathToFileURL(join(dirname(artifact.entry), 'capture-pages', 'index.exposure.html')).href)
        await page.evaluate(() => window.__ready)
        async function sample(seconds) {
          const receipt = await page.evaluate(
            (id, t) => {
              window.__timelines[id].time(t + 0.5)
              return window.__environmentReceipt
            },
            id,
            seconds
          )
          assert.ok(receipt)
          assert.ok(
            Math.abs(receipt.frame - fps * seconds) < 1e-8,
            JSON.stringify({ kind, fps, seconds, frame: receipt.frame })
          )
          const png = await page.screenshot()
          return { positions: receipt.positions, hash: createHash('sha256').update(png).digest('hex'), png }
        }
        const before = await sample(0)
        const target = await sample(0.375)
        assert.notEqual(target.hash, before.hash)
        assert.notDeepEqual(target.positions, before.positions)
        await sample(0.75)
        const repeat = await sample(0.375)
        assert.equal(repeat.hash, target.hash)
        assert.deepEqual(repeat.positions, target.positions)
        if (common) {
          assert.equal(target.hash, common.hash, kind + ' must draw identical pixels at the same source seconds')
          for (let i = 0; i < common.positions.length; i++)
            for (let j = 0; j < common.positions[i].length; j++)
              assert.ok(Math.abs(common.positions[i][j] - target.positions[i][j]) < 1e-9)
        } else common = target
        writeFileSync(join(out, id + '.png'), target.png)
        evidence.push({ kind, fps, seconds: 0.375, hash: target.hash, movedSinceStart: before.hash !== target.hash })
      } finally {
        await page.close()
      }
    }
  }
} finally {
  await browser.close()
}
writeFileSync(join(out, 'result.json'), JSON.stringify(evidence, null, 2))
console.log(JSON.stringify(evidence))
