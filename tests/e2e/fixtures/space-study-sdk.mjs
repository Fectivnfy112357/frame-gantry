import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { createRequire } from 'node:module'
import puppeteer from 'puppeteer-core'
import { compileAssembly, describe, loadTheme } from '@framegantry/sdk'

const require = createRequire(import.meta.url)
const root = process.cwd()
const sdk = join(root, 'node_modules/@framegantry/sdk')
assert.ok(require.resolve('@framegantry/sdk').startsWith(sdk))
const reported = describe('geom.sweep')
assert.match(JSON.stringify(reported), /ctx\.scene3d\.geom\.sweep/)
const leaf = 'space-study-proof'
const component = join(root, 'components/shots', leaf)
mkdirSync(join(component, 'src'), { recursive: true })
const manifest = JSON.parse(readFileSync(join(sdk, 'components/shots/terrain-flyover/manifest.json'), 'utf8'))
manifest.id = 'shot.' + leaf
manifest.inputs = [{ name: 'case', type: 'enum', required: true, enum: ['steelframe', 'truss'] }]
manifest.themeTokens.consumes = [...new Set([...manifest.themeTokens.consumes, 'color.success', 'color.warning'])]
manifest.randomness.usesSeed = true
manifest.timing.durationFrames = 48
writeFileSync(join(component, 'manifest.json'), JSON.stringify(manifest))
writeFileSync(join(component, 'src/index.ts'), readFileSync(new URL('./space-study-source.txt', import.meta.url)))
const composition = { width: 768, height: 432, fps: 24, durationFrames: 48, seed: 21 }
const themeId = 'dark-grid'
const browser = await puppeteer.launch({
  executablePath: process.env.FRAMEGANTRY_CONTACT_CHROME ?? join(homedir(), '.cache', 'missing-capture-browser'),
  args: ['--no-sandbox', '--use-gl=angle', '--use-angle=gl-egl', '--allow-file-access-from-files']
})
const facts = []
try {
  for (const variant of ['steelframe', 'truss']) {
    const out = join(root, 'out', 'space-study-' + variant)
    const compositionId = 'space-' + variant
    const { artifact } = await compileAssembly(
      {
        assemblyVersion: 'qpa/1.1.0',
        composition: { id: compositionId, ...composition },
        theme: { base: themeId },
        components: [
          {
            path: leaf,
            stage: 'three',
            component: { id: manifest.id, version: manifest.version },
            slots: { case: variant }
          }
        ]
      },
      { root, outDir: out, themeId, theme: loadTheme(root, themeId) }
    )
    const page = await browser.newPage()
    try {
      await page.setViewport({ width: composition.width, height: composition.height })
      await page.goto(pathToFileURL(artifact.entry).href, { waitUntil: 'domcontentloaded' })
      assert.equal(await page.evaluate(() => window.__ready), true)
      const rows = []
      for (const [run, frame] of [0, 24, 47, 0].entries()) {
        const evidence = await page.evaluate(
          ({ frame, compositionId }) => {
            window.__timelines[compositionId].time(frame / 24)
            return window.__spaceStudy
          },
          { frame, compositionId }
        )
        const png = Buffer.from(await page.screenshot())
        writeFileSync(join(out, 'frame-' + frame + '-' + run + '.png'), png)
        rows.push({ ...evidence, sha256: createHash('sha256').update(png).digest('hex') })
      }
      assert.deepEqual(rows[0], rows[3])
      assert.deepEqual(
        rows.map((row) => row.distance),
        [-3.1, (10 * 24) / 47 - 5, 3.1, -3.1]
      )
      assert.ok(rows.every((e) => e.ridges > 0 && e.sectionCount > 0))
      assert.equal(new Set(rows.map((e) => e.sha256)).size, 3)
      facts.push({ variant, rows })
    } finally {
      await page.close()
    }
  }
  assert.notEqual(facts[0].rows[0].sha256, facts[1].rows[0].sha256)
  console.log(JSON.stringify(facts))
} finally {
  await browser.close()
}
