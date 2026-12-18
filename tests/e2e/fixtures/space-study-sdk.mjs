import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { createRequire } from 'node:module'
import { spawnSync } from 'node:child_process'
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
const almost = (actual, expected) => {
  assert.equal(actual.length, expected.length)
  actual.forEach((v, i) => assert.ok(Math.abs(v - expected[i]) < 1e-9, JSON.stringify({ actual, expected })))
}
function readLoad(png, { view: projected, appearance }) {
  const { width, height } = composition
  const [x, y, z] = projected
  assert.ok(
    Math.abs(x) < 1 && Math.abs(y) < 1 && Math.abs(z) < 1,
    'the loaded carriage must be inside the adopted view'
  )
  const rgba = spawnSync(
    'ffmpeg',
    [
      '-v',
      'error',
      '-threads',
      '1',
      '-i',
      'pipe:0',
      '-frames:v',
      '1',
      '-threads',
      '1',
      '-pix_fmt',
      'rgba',
      '-f',
      'rawvideo',
      'pipe:1'
    ],
    { input: png, maxBuffer: width * height * 4 + 65536 }
  )
  assert.equal(rgba.status, 0, String(rgba.stderr))
  const xc = Math.floor(((x + 1) * width) / 2),
    yc = Math.floor(((1 - y) * height) / 2)
  for (let py = Math.max(0, yc - 3); py <= Math.min(height - 1, yc + 3); py++) {
    for (let px = Math.max(0, xc - 3); px <= Math.min(width - 1, xc + 3); px++) {
      const i = (py * width + px) * 4
      const [r, g, b] = rgba.stdout.subarray(i, i + 3)
      if (r > 150 && r > g * 1.6 && b > g * 1.4) return [px, py, r, g, b]
    }
  }
  const sample = (px, py) => {
    const i = (py * width + px) * 4
    return [...rgba.stdout.subarray(i, i + 3)]
  }
  const bounds = [width, height, -1, -1]
  let magentaPixels = 0
  for (let py = 0; py < height; py++)
    for (let px = 0; px < width; px++) {
      const [r, g, b] = sample(px, py)
      if (r > 150 && r > g * 1.6 && b > g * 1.4) {
        magentaPixels++
        bounds[0] = Math.min(bounds[0], px)
        bounds[1] = Math.min(bounds[1], py)
        bounds[2] = Math.max(bounds[2], px)
        bounds[3] = Math.max(bounds[3], py)
      }
    }
  assert.fail(
    'the adopted carriage was not visible at its projected position: ' +
      JSON.stringify({ projected, xc, yc, appearance, center: sample(xc, yc), magentaPixels, bounds })
  )
}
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
        const sha256 = createHash('sha256').update(png).digest('hex')
        const evidenceDir = process.env.FRAMEGANTRY_GEOMETRY_EVIDENCE_DIR
        if (evidenceDir) {
          mkdirSync(evidenceDir, { recursive: true })
          const name = join(evidenceDir, variant + '-' + frame + '-' + run)
          writeFileSync(name + '.png', png)
          writeFileSync(name + '.json', JSON.stringify({ evidence, sha256 }))
        }
        assert.equal(evidence.slide.appearance.rayHits[0]?.load, true, JSON.stringify(evidence.slide.appearance))
        rows.push({ ...evidence, drawnLoad: readLoad(png, evidence.slide), sha256 })
      }
      assert.deepEqual(rows[0], rows[3])
      const [lo, hi] = variant === 'steelframe' ? [-3.1, 3.1] : [-1.1, 2]
      const distances = [lo, (10 * 24) / 47 - 5, hi, lo]
      almost(
        rows.map((row) => row.distance),
        distances
      )
      for (const [i, { slide }] of rows.entries()) {
        // The mirrored quarter-turn maps parent-local +X to world +Z.
        // Compute expected points from the mount dimensions, not the solver's local matrix.
        const d = distances[i]
        almost(slide.limit, [lo, hi])
        almost(slide.worldAxis, variant === 'steelframe' ? [0, 0, 1] : [0, 1, 0])
        almost(slide.worldPivot, variant === 'steelframe' ? [8.1, 1.5, 1.2 + d] : [4.2, 2.3 + d, 8.1])
        assert.equal(slide.limited, i !== 1)
        assert.equal(slide.missingAxis, true)
      }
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
