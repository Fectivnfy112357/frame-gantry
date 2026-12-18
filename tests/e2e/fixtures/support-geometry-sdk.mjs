import assert from 'node:assert/strict'
import { cpSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { compileAssembly, loadTheme } from '@framegantry/sdk'
import puppeteer from 'puppeteer-core'

const root = process.cwd()
const example = 'node_modules/@framegantry/sdk/examples/scenery'
const component = 'components/shots/support-study'
const original = readFileSync(join(example, component, 'src/index.ts'), 'utf8')
cpSync(join(example, component), component, { recursive: true })
const instrument = (source) =>
  source.replace('    el.take =', '    const oldChildren = new Set(ctx.scene.children)\n    el.take =').replace(
    '    })\n  },\n  drawAt',
    `    })
    // Test-only observation of actual drawn skeleton and carrier, no pose or clock changes.
    const pieces = ctx.scene.children.find((child) => !oldChildren.has(child))
    window.__readSupportGeometry = () => {
      ctx.scene.updateMatrixWorld(true)
      const marker = ctx.scene.getObjectByName('support-endpoint:actor')
      const legs = []
      marker.parent.traverse((joint) => {
        if (joint.isGroup && Math.abs(joint.position.x + 0.089) < 1e-9 && joint.position.y === 0) legs.push(joint)
      })
      if (legs.length !== 1) throw Error('fixture expected one real left thigh')
      const [thigh] = legs
      const knee = thigh.children.find((node) => node.isGroup)
      const foot = knee.children.find((node) => node.isGroup)
      const sole = foot.children[0]
      const v = () => new ctx.three.Vector3()
      const anchor = pieces.children[0].localToWorld(v().set(0.25, 0.08, 0))
      const end = foot.localToWorld(v().set(0, sole.position.y - sole.scale.y, sole.position.z))
      return {
        anchor: anchor.toArray(),
        sole: end.toArray(),
        endpointError: end.distanceTo(anchor),
        declaredError: marker.getWorldPosition(v()).distanceTo(anchor),
        lengths: [
          thigh.getWorldPosition(v()).distanceTo(knee.getWorldPosition(v())),
          knee.getWorldPosition(v()).distanceTo(foot.getWorldPosition(v()))
        ],
        impacts: el.take.impacts
      }
    }
  },
  drawAt`
  )
const browser = await puppeteer.launch({
  executablePath: process.env.FRAMEGANTRY_CONTACT_CHROME,
  args: ['--no-sandbox', '--allow-file-access-from-files', '--use-gl=angle', '--use-angle=gl-egl']
})
try {
  const variants = [
    ['water', 'hit', 1.62, ''],
    ['mirror', 'hit', 1.62, "reflection: { kind: 'planar', id: 'not-a-physical-id', scale: 0.5 },"],
    ['short-floor', 'floor', 1.52, ''],
    ['miss', 'miss', 1.62, '']
  ]
  const accepted = {}
  for (const [name, impact, height, reflect] of variants) {
    const source = original
      .replace('height: 1.62', 'height: ' + height)
      .replace('water: { level: 0,', 'water: { ' + reflect + ' level: 0,')
    writeFileSync(join(component, 'src/index.ts'), instrument(source))
    const scene = JSON.parse(readFileSync(join(example, 'support-study.json'), 'utf8'))
    scene.components[0].slots = { impact }
    const outDir = join(root, 'out', 'support-geometry', name)
    mkdirSync(outDir, { recursive: true })
    const { artifact } = await compileAssembly(scene, {
      root,
      outDir,
      themeId: scene.theme.base,
      theme: loadTheme(root, scene.theme.base)
    })
    const page = await browser.newPage()
    try {
      await page.setViewport({ width: scene.composition.width, height: scene.composition.height })
      const errors = []
      page.on('pageerror', (e) => errors.push(String(e)))
      await page.goto(pathToFileURL(artifact.entry).href)
      assert.equal(
        await page.evaluate(async () => {
          await window.__ready
          return window.__renderSdk.ready.ok
        }),
        true
      )
      const rows = []
      for (let frame = 8; frame <= 20; frame++) {
        const geometry = await page.evaluate((frame) => {
          window.__timelines['support-study'].time(frame / 24)
          return window.__readSupportGeometry()
        }, frame)
        const pixels = await page.screenshot()
        writeFileSync(join(outDir, frame + '.png'), pixels)
        rows.push({ frame, ...geometry, png: createHash('sha256').update(pixels).digest('hex') })
      }
      assert.deepEqual(errors, [])
      assert.equal(new Set(rows.map((row) => row.png)).size, rows.length)
      assert.ok(Math.hypot(...rows[0].anchor.map((value, i) => value - rows.at(-1).anchor[i])) > 0.25)
      const maxPhysicalError = Math.max(...rows.map((row) => row.endpointError))
      const maxDeclaredError = Math.max(...rows.map((row) => row.declaredError))
      assert.ok(maxPhysicalError < 1e-6 && maxDeclaredError < 1e-6)
      assert.ok(rows.every(({ lengths }) => lengths[0] > lengths[1] && lengths[0] / lengths[1] < 1.01))
      const impacts = rows[0].impacts.filter(({ kind }) => kind === 'enter')
      assert.equal(impacts.length, name === 'miss' ? 0 : 1)
      if (impacts.length) assert.equal(impacts[0].surfaceId, name === 'short-floor' ? 'yard' : 'surface')
      accepted[name] = {
        uniqueFrames: rows.length,
        maxPhysicalError,
        maxDeclaredError,
        lengths: rows[0].lengths,
        impacts
      }
      writeFileSync(join(outDir, 'measurements.json'), JSON.stringify(rows, null, 2))
    } finally {
      await page.close()
    }
  }
  assert.deepEqual(accepted.water.impacts, accepted.mirror.impacts)
  assert.ok(accepted.water.lengths[0] > accepted['short-floor'].lengths[0])
  console.log(JSON.stringify(accepted))
} finally {
  writeFileSync(join(component, 'src/index.ts'), original)
  await browser.close()
}
