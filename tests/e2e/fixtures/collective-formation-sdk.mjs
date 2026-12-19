import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { spawnSync } from 'node:child_process'
import { compileAssembly, loadTheme } from '@framegantry/sdk'
import puppeteer from 'puppeteer-core'

const root = process.cwd()
const component = 'components/shots/formation-proof'
mkdirSync(join(component, 'src'), { recursive: true })
const manifest = {
  manifestVersion: '1.2.0',
  id: 'shot.formation-proof',
  version: '1.0.0',
  granularity: 'shot',
  modality: 'dom',
  inputs: [{ name: 'reverse', type: 'enum', enum: ['yes', 'no', 'cross'], required: false }],
  children: null,
  themeTokens: { consumes: ['color.surface', 'color.text', 'color.accent', 'color.warning'], optional: [] },
  assets: [],
  license: { source: 'self', license: 'MIT', redistributable: true },
  timing: { durationFrames: 48, cutPointsDeclared: [] },
  randomness: { usesSeed: false },
  acceptance: {},
  capabilities: { requiresWebGL: false, requiresThree: false, requiresPixi: false, perFrameRender: true },
  drawContract: { perFrameRender: true, awaitReady: true, deterministic: true },
  failureHints: {}
}
writeFileSync(join(component, 'manifest.json'), JSON.stringify(manifest))
writeFileSync(
  join(component, 'src', 'index.ts'),
  `
export default {
  mount(el, ctx) {
    const p = ctx.primitives
    const zero = [0, 0, 0]
    const initial = [
      { id: 'left-member', position: [10, 16, 0], velocity: zero },
      { id: 'right-member', position: [10, 40, 0], velocity: zero }
    ]
    const targets = [
      { id: 'left-point', position: [42, 16, 0] },
      { id: 'right-point', position: [42, 40, 0] }
    ]
    const reverse = ctx.slots.reverse === 'yes'
    if (ctx.slots.reverse === 'cross') {
      targets[0].position[1] = 40
      targets[1].position[1] = 16
    }
    const formation = p.prepareFormation({
      initial: reverse ? initial.reverse() : initial,
      targets: reverse ? targets.reverse() : targets,
      startSeconds: 0,
      arrivalSeconds: new Map([['left-point', 1], ['right-point', 1]]),
      mode: 'ordered',
      occupancy: 'unique',
      minSeparation: 8
    })
    const tokens = ['color.text', 'color.accent']
    ctx.dom.tree({ children: [
      { id: 'bg', style: { inset: true, background: 'color.surface' } },
      ...initial.map(({ id }, i) => ({
        id,
        style: { x: 0, y: 0, w: 6, h: 6, background: tokens[i] }
      })),
      { id: 'field-member', style: { x: 10, y: 5, w: 4, h: 4, background: 'color.warning' } },
      { id: 'ephemeral-particle', style: { x: 52, y: 52, w: 6, h: 6, background: 'color.accent' } }
    ] })
    el.formation = formation
    const epoch = ctx.clock.projectSeconds
    el.steering = p.prepareSteering({
      tick: 0, individuals: [{ id: 'field-member', position: [10,5,0], velocity: zero }]
    }, 2, {
      stepSeconds: .5, radius: 1, minSeparation: 0, separation: 0, alignment: 0, cohesion: 0,
      acceleration: { epochSeconds: epoch, field: {
        kind: 'external', quantity: 'acceleration', sample: () => [24,0,0],
        strength: (t) => t < epoch + .5 ? 1 : 0
      }}
    }, { maxSteps: 2, maxStateRows: 3 })
    el.particles = {
      count: 1, originX: 52, originY: 52, velocityX: 0, velocityY: 0, gravity: 0, lifeFrames: 8, jitter: 0, seed: 2
    }
  },
  drawAt(ctx) {
    const p = ctx.primitives
    const formation = ctx.el.formation
    const rows = formation.at(p.localSecondsOf(ctx.clock))
    for (const { id, position } of rows) ctx.dom.get(id).set({ x: position[0], y: position[1] })
    const [particle] = p.particlesAt(ctx.el.particles, ctx.clock.localFrame)
    ctx.dom.get('ephemeral-particle').set({ opacity: particle.life })
    const step = Math.floor(p.localSecondsOf(ctx.clock) / .5)
    const [field] = ctx.el.steering.at(Math.min(step,2)).individuals
    ctx.dom.get(field.id).set({ x: field.position[0], y: field.position[1] })
    window.formationProof = { field, clearance: formation.clearance, assignments: formation.assignments, positions: rows.map(({id,position}) => ({id,position})) }
  }
}`
)
const themeId = 'dark-grid'
const out = join(root, 'out', 'formation-proof')
const browser = await puppeteer.launch({
  executablePath: process.env.FRAMEGANTRY_CONTACT_CHROME,
  args: ['--no-sandbox', '--allow-file-access-from-files', '--disable-gpu']
})
const proof = {}
try {
  for (const variant of ['no', 'yes', 'cross']) {
    const doc = {
      assemblyVersion: 'qpa/1.1.0',
      composition: { id: 'collective-proof', fps: 24, width: 64, height: 64, durationFrames: 48, seed: 7 },
      theme: { base: themeId },
      components: [
        {
          path: 'formation',
          stage: 'dom',
          component: { id: manifest.id, version: '1.0.0' },
          slots: { reverse: variant }
        }
      ]
    }
    const outDir = join(out, variant)
    mkdirSync(outDir, { recursive: true })
    const { artifact } = await compileAssembly(doc, { root, outDir, themeId, theme: loadTheme(root, themeId) })
    const page = await browser.newPage()
    try {
      await page.setViewport({ width: 64, height: 64 })
      await page.goto(pathToFileURL(artifact.entry).href)
      await page.evaluate(() => window.__ready)
      const results = []
      for (const frame of [24, 0, 12, 24]) {
        const values = await page.evaluate((f) => {
          window.__timelines['collective-proof'].time(f / 24)
          return window.formationProof
        }, frame)
        const [x, expectedParticle] = frame === 24 ? [42, false] : frame === 12 ? [26, false] : [10, true]
        assert.deepEqual(values.assignments, [
          { individualId: 'left-member', targetId: 'left-point' },
          { individualId: 'right-member', targetId: 'right-point' }
        ])
        const ys = variant === 'cross' && frame !== 0 ? (frame === 12 ? [28, 28] : [40, 16]) : [16, 40]
        assert.deepEqual(values.positions, [
          { id: 'left-member', position: [x, ys[0], 0] },
          { id: 'right-member', position: [x, ys[1], 0] }
        ])
        assert.deepEqual(values.clearance, {
          required: 8,
          coverage: 'complete',
          window: [0, 1],
          deadlines: [
            { id: 'left-member', targetId: 'left-point', seconds: 1, residual: 0 },
            { id: 'right-member', targetId: 'right-point', seconds: 1, residual: 0 }
          ],
          issues:
            variant === 'cross' ? [{ pair: ['left-member', 'right-member'], status: 'violated', deficit: [8, 8] }] : []
        })
        const png = await page.screenshot()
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
          { input: png }
        )
        assert.equal(rgba.status, 0, rgba.stderr.toString())
        const pixel = (x, y) => rgba.stdout.subarray((y * 64 + x) * 4, (y * 64 + x) * 4 + 3)
        const background = pixel(1, 1)
        const fieldX = 10 + 6 * (frame / 12)
        assert.deepEqual(values.field, {
          id: 'field-member',
          position: [fieldX, 5, 0],
          velocity: [frame === 0 ? 0 : 12, 0, 0]
        })
        assert.notDeepEqual(pixel(fieldX + 2, 7), background)
        if (frame > 0) assert.deepEqual(pixel(12, 7), background)
        for (const y of ys) assert.notDeepEqual(pixel(x + 3, y + 3), background)
        if (variant === 'cross' && frame === 12) {
          assert.deepEqual(pixel(x + 3, 19), background)
          assert.deepEqual(pixel(x + 3, 43), background)
        }
        assert.equal(!pixel(54, 54).equals(background), expectedParticle)
        const sha = createHash('sha256').update(png).digest('hex')
        writeFileSync(join(outDir, frame + '.png'), png)
        results.push({ frame, values, sha })
      }
      assert.deepEqual(results[0], results.at(-1))
      proof[variant] = results
    } finally {
      await page.close()
    }
  }
  assert.deepEqual(
    proof.no.map(({ values }) => values),
    proof.yes.map(({ values }) => values)
  )
  console.log(JSON.stringify(proof))
} finally {
  await browser.close()
}
