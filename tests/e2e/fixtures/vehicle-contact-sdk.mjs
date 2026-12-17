import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { cpSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { compileAssembly, loadTheme } from '@framegantry/sdk'
import puppeteer from 'puppeteer-core'

const root = process.cwd()
const sdkRoot = join(root, 'node_modules/@framegantry/sdk')
const template = join(sdkRoot, 'components/shots/game-race')
const themeId = 'dark-grid'
const fps = 24,
  width = 640,
  height = 360,
  durationFrames = 6
const evidence = join(root, 'out', 'vehicle-contact')
mkdirSync(evidence, { recursive: true })
const read = (path) => JSON.parse(readFileSync(path, 'utf8'))
const hash = (bytes) => createHash('sha256').update(bytes).digest('hex')
const doc = {
  assemblyVersion: 'qpa/1.1.0',
  composition: { id: 'contact', width, height, fps, durationFrames, seed: 21 },
  theme: { base: themeId },
  components: [{ path: 'race', stage: 'three', component: { id: 'shot.game-race', version: '1.0.0' } }]
}
const browser = await puppeteer.launch({
  executablePath: process.env.FRAMEGANTRY_CONTACT_CHROME,
  args: ['--no-sandbox', '--allow-file-access-from-files', '--use-gl=angle', '--use-angle=gl-egl']
})

const evidenceRows = {}
try {
  // The packaged race component and renderer are unchanged. Only public
  // authored scene data varies. Each test project owns its own asset manifest.
  for (const [label, x] of [
    ['crossing', 0],
    ['clear', 3]
  ]) {
    const project = join(root, 'out', 'contact-' + label)
    const authorDir = join(project, 'components/shots/game-race')
    mkdirSync(authorDir, { recursive: true })
    cpSync(template, authorDir, { recursive: true })
    const sceneFile = join(authorDir, 'assets/scene.json')
    const scene = read(sceneFile)
    scene.terrain.heightScale = 0.01
    delete scene.water
    const [kart, pylon] = scene.entities
    kart.transform.position = [0, 0.45, 0]
    pylon.transform.position = [x, 0.45, 2.5]
    scene.entities = [kart, pylon]
    Object.assign(scene.game.vehicle, {
      engineForce: 691200,
      drag: 0,
      maxSpeed: 120,
      grip: 1,
      start: { position: [0, 0.45, 0], heading: 0 }
    })
    delete scene.game.ai
    scene.game.inputs = [{ frame: 0, action: 'throttle', value: 1 }]
    scene.camera.points = [
      [5, 7, -10],
      [5, 7, -9]
    ]
    scene.camera.lookAt = [
      [0, 0.45, 2],
      [0, 0.45, 2]
    ]
    const sceneBytes = Buffer.from(JSON.stringify(scene))
    writeFileSync(sceneFile, sceneBytes)
    const manifestFile = join(authorDir, 'manifest.json')
    const manifest = read(manifestFile)
    const asset = manifest.assets.find(({ path }) => path === 'assets/scene.json')
    Object.assign(asset, { bytes: sceneBytes.length, sha256: hash(sceneBytes) })
    writeFileSync(manifestFile, JSON.stringify(manifest))

    const { artifact } = await compileAssembly(doc, {
      root: project,
      outDir: join(project, 'build'),
      themeId,
      theme: loadTheme(root, themeId)
    })
    const page = await browser.newPage()
    try {
      await page.setViewport({ width, height })
      const errors = []
      page.on('pageerror', (error) => errors.push(String(error)))
      await page.goto(pathToFileURL(resolve(artifact.entry)).href)
      assert.equal(
        await page.evaluate(async () => {
          await window.__ready
          return window.__renderSdk.ready.ok
        }),
        true
      )
      const rows = []
      for (const frame of [0, 2, 1, 2]) {
        const sample = await page.evaluate(
          ({ frame, fps }) => {
            window.__timelines.contact.time(frame / fps)
            const digit = document.querySelector('strong')?.textContent
            const renders = window.__renderSdk.renderCounts.race
            return { digit, rendered: Number.isFinite(renders) && renders > 0 }
          },
          { frame, fps }
        )
        const png = Buffer.from(await page.screenshot())
        writeFileSync(join(evidence, label + '-' + frame + '.png'), png)
        rows.push({ frame, ...sample, sha256: hash(png) })
      }
      assert.deepEqual(errors, [])
      assert.deepEqual(rows[1], rows[3])
      const firstStep = rows[2]
      assert.equal(firstStep.digit, label === 'crossing' ? '0' : '432')
      assert.equal(firstStep.rendered, true)
      assert.equal(rows[0].digit, '0')
      evidenceRows[label] = rows
    } finally {
      await page.close()
    }
  }
} finally {
  await browser.close()
}
assert.notEqual(evidenceRows.crossing[2].sha256, evidenceRows.clear[2].sha256)
writeFileSync(join(evidence, 'observed.json'), JSON.stringify(evidenceRows, null, 2))
console.log(JSON.stringify(evidenceRows))
