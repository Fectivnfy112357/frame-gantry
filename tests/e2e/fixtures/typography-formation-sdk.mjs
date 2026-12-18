import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { compileAssembly, loadTheme } from '@framegantry/sdk'
import puppeteer from 'puppeteer-core'

// Only font data comes from the fixture directory. SDK, compiler, vendor, and
// capture are the installed package as seen by an ordinary consumer project.
const fontSource = process.argv[2]
assert.ok(fontSource, 'pass the directory containing typography-regular.ttf and typography-bold.ttf')
const root = process.cwd()
const component = join(root, 'components/shots/typography-formation')
mkdirSync(join(component, 'src'), { recursive: true })
mkdirSync(join(component, 'assets'), { recursive: true })
const fontMetadata = {}
const assets = ['regular', 'bold'].map((face) => {
  const file = 'typography-' + face + '.ttf'
  const data = readFileSync(join(fontSource, file))
  const path = 'assets/' + file
  const sha256 = createHash('sha256').update(data).digest('hex')
  writeFileSync(join(component, path), data)
  fontMetadata[face] = sha256
  return { path, sha256, bytes: data.byteLength, required: true, kind: 'font' }
})
const id = 'shot.typography-formation'
const manifest = {
  manifestVersion: '1.2.0',
  id,
  version: '1.0.0',
  granularity: 'shot',
  modality: 'dom',
  inputs: [
    {
      name: 'case',
      type: 'enum',
      enum: ['regular', 'bold', 'transform', 'recolor', 'hidden', 'fill-counter', 'missing-glyph'],
      required: true
    }
  ],
  children: null,
  themeTokens: { consumes: ['color.surface', 'color.text', 'color.success', 'color.accent'], optional: [] },
  assets,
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
  join(component, 'src/index.ts'),
  `
const fontDigests = ${JSON.stringify(fontMetadata)}
const count = 12
export default {
  async mount(state, ctx) {
    const kind = ctx.slots.case
    const face = kind === 'bold' ? 'bold' : 'regular'
    const response = await fetch(face === 'bold' ? ctx.asset('assets/typography-bold.ttf') : ctx.asset('assets/typography-regular.ttf'))
    if (!response.ok) throw new Error('registered font unavailable')
    const data = new Uint8Array(await response.arrayBuffer())
    const affine = kind === 'transform' ? [1.2, 0, 0, 0.8, 24, 22] : [1, 0, 0, 1, 16, 16]
    const { run, outlines, targets } = ctx.authoring.solve.typography({
      font: { id: 'proof-font', digest: fontDigests[face], data },
      text: kind === 'missing-glyph' ? String.fromCodePoint(0x10ffff) : 'O',
      fontSize: 100,
      contourTolerance: 0.1,
      // The single mounted scene consumes a local read-only value, not a
      // published cross-instance result or a second font operation.
      targets: { count, transform: affine }
    })
    if (!targets || targets.unit !== 'design' || targets.unplaced) throw new Error('no complete typography target set')
    function convert(transform, x, y) {
      const [a, b, c, d, e, f] = transform
      return [a * x + c * y + e, b * x + d * y + f, 0]
    }
    const points = targets.points.map(({ x, y, pointId, regionId }) => ({
      id: pointId, regionId, local: [x,y], position: convert(targets.transform, x, y)
    }))
    const initial = points.map((_, i) => ({
      id: 'member-' + String(i).padStart(2, '0'),
      position: [150 + 12 * (i % 2), 13 + 10 * i, 0],
      velocity: [0,0,0]
    }))
    state.formation = ctx.primitives.prepareFormation({
      initial,
      targets: points.map(({ id, position }) => ({ id, position })),
      startSeconds: 0,
      arrivalSeconds: new Map(points.map(({ id }) => [id, 1])),
      mode: 'ordered',
      occupancy: 'unique'
    })
    state.proof = {
      fontDigest: run.fontDigest, transform: targets.transform, points,
      assignments: state.formation.assignments, initial: initial.map(({ id, position }) => ({ id, position }))
    }

    ctx.dom.tree({ children: [{ id: 'paper', style: { inset: true, background: 'color.surface' } }] })
    const fill = { kind: 'solid', token: 'color.text' }
    const glyph = outlines[0]
    const contours = glyph.contours.map((ring) => ring.points.map(([x,y]) => convert(affine,x,y).slice(0, 2)))
    const atoms = [{ kind: 'path', closed: true, fill, contours }]
    if (kind === 'fill-counter') {
      // Deliberate visual-only negative: geometry and assignments remain
      // correct, while the actual output visibly destroys the negative space.
      const counter = glyph.contours.findIndex((ring) => ring.orientation === -1)
      atoms.push({ kind: 'path', closed: true, fill, contours: [contours[counter]] })
    }
    ctx.dom.vectorLayer({ width: ctx.composition.width, height: ctx.composition.height, atoms })
    ctx.dom.tree({ children: initial.map(({ id }) => ({
      id, style: {
        x: 0, y: 0, w: 4, h: 4, background: kind === 'recolor' ? 'color.accent' : 'color.success',
        opacity: kind === 'hidden' ? 0 : 1
      }
    })) })
  },
  drawAt(ctx) {
    const value = ctx.el.proof
    const rows = ctx.el.formation.at(ctx.primitives.localSecondsOf(ctx.clock))
    for (const { id, position } of rows) ctx.dom.get(id).set({ x: position[0] - 2, y: position[1] - 2 })
    window.typographyFormation = { ...value, positions: rows.map(({ id, position }) => ({ id, position })) }
  }
}
`
)

const width = 192
const height = 144
const themeId = 'dark-grid'
const out = join(root, 'out', 'typography-formation')
const color = { paper: [15, 23, 42], stroke: [226, 232, 240], member: [34, 197, 94], recolor: [56, 189, 248] }
const bounds = {
  regular: { outer: [4, 12, 63, 76], inner: [14, 22, 53, 66] },
  bold: { outer: [4, 12, 71, 76], inner: [18.5, 26.5, 56.5, 61.5] }
}
const sameColor = (a, b) => a.length === b.length && a.every((value, i) => b[i] === value)
const inBox = ([x, y], [left, top, right, bottom]) => left < x && x < right && top < y && y < bottom
function rgbaOf(png) {
  const decoded = spawnSync(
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
  assert.equal(decoded.status, 0, decoded.stderr.toString())
  assert.equal(decoded.stdout.length, width * height * 4)
  return decoded.stdout
}

const prepared = new Map()
for (const variant of manifest.inputs[0].enum) {
  const dir = join(out, variant)
  mkdirSync(dir, { recursive: true })
  const doc = {
    assemblyVersion: 'qpa/1.1.0',
    composition: { id: 'typography-formation', fps: 24, width, height, durationFrames: 48, seed: 7 },
    theme: { base: themeId },
    components: [{ path: 'word', stage: 'dom', component: { id, version: manifest.version }, slots: { case: variant } }]
  }
  const installed = await compileAssembly(doc, { root, outDir: dir, themeId, theme: loadTheme(root, themeId) })
  prepared.set(variant, { dir, entry: installed.artifact.entry })
}

assert.ok(process.env.FRAMEGANTRY_CONTACT_CHROME)
const browser = await puppeteer.launch({
  executablePath: process.env.FRAMEGANTRY_CONTACT_CHROME,
  args: ['--no-sandbox', '--allow-file-access-from-files', '--disable-gpu']
})
const proof = {}
try {
  for (const [variant, { dir, entry }] of prepared) {
    const page = await browser.newPage()
    try {
      await page.setViewport({ width, height, deviceScaleFactor: 1 })
      await page.goto(pathToFileURL(entry).href)
      const ready = page.evaluate(async () => {
        await window.__ready
        return true
      })
      if (variant === 'missing-glyph') {
        await assert.rejects(ready, /E_AUTHORING_GLYPH_MISSING/)
        assert.equal(await page.evaluate(() => Boolean(window.typographyFormation)), false)
        proof[variant] = { rejectedBeforeDraw: true }
        continue
      }
      assert.equal(await ready, true)
      const frames = variant === 'regular' ? [24, 0, 12, 24] : [24]
      const shape = variant === 'bold' ? bounds.bold : bounds.regular
      const expectedAffine = variant === 'transform' ? [1.2, 0, 0, 0.8, 24, 22] : [1, 0, 0, 1, 16, 16]
      proof[variant] = []
      for (const [order, frame] of frames.entries()) {
        const value = await page.evaluate((f) => {
          window.__timelines['typography-formation'].time(f / 24)
          return window.typographyFormation
        }, frame)
        assert.equal(value.fontDigest, fontMetadata[variant === 'bold' ? 'bold' : 'regular'])
        assert.deepEqual(value.transform, expectedAffine)
        assert.equal(value.points.length, 12)
        assert.equal(new Set(value.points.map(({ id }) => id)).size, 12)
        const [sx, , , sy, ox, oy] = expectedAffine
        const at = (x, y) => [sx * x + ox, sy * y + oy]
        for (const target of value.points) {
          assert.ok(
            inBox(target.local, shape.outer) && !inBox(target.local, shape.inner),
            'never place a target in the counter or outside the glyph'
          )
          assert.deepEqual(target.position, [...at(...target.local), 0], 'local-to-mount affine applied once')
          assert.equal(JSON.parse(target.regionId)[1], value.fontDigest)
        }

        const png = Buffer.from(await page.screenshot())
        writeFileSync(join(dir, order + '-frame-' + frame + '.png'), png)
        const rgba = rgbaOf(png)
        const pixel = (x, y) =>
          rgba.subarray((Math.floor(y) * width + Math.floor(x)) * 4, (Math.floor(y) * width + Math.floor(x)) * 4 + 3)
        const hue = variant === 'recolor' ? color.recolor : color.member
        const counts = { members: 0, stroke: 0 }
        for (let i = 0; i < rgba.length; i += 4) {
          const rgb = rgba.subarray(i, i + 3)
          counts.members += Number(sameColor(rgb, hue))
          counts.stroke += Number(sameColor(rgb, color.stroke))
        }
        assert.ok(counts.stroke > 1000, 'the installed DOM vector renderer paints actual ink')
        for (const row of value.positions) {
          const assignment = value.assignments.find(({ individualId }) => individualId === row.id)
          assert.ok(assignment)
          const target = value.points.find(({ id }) => id === assignment.targetId)
          assert.ok(target)
          const source = value.initial.find(({ id }) => id === row.id).position
          const t = frame / 24
          assert.ok(
            source.every((v, axis) => Math.abs(row.position[axis] - (v + (target.position[axis] - v) * t)) < 1e-9)
          )
          assert.equal(
            sameColor(pixel(row.position[0], row.position[1]), hue),
            variant !== 'hidden',
            'pixels must agree with the current motion sample, and a transparent member must not pass visual coverage'
          )
        }
        assert.equal(counts.members > 0, variant !== 'hidden')
        // Sample an independent inner rectangle across the actual negative
        // space, far enough from antialiasing and localized dot edges.
        const [left, top, right, bottom] = shape.inner
        for (const x of [left + 8, (left + right) / 2, right - 8]) {
          for (const y of [top + 8, (top + bottom) / 2, bottom - 8]) {
            assert.ok(sameColor(pixel(...at(x, y)), variant === 'fill-counter' ? color.stroke : color.paper))
          }
        }
        proof[variant].push({ frame, ...value, counts, png: createHash('sha256').update(png).digest('hex') })
      }
    } finally {
      await page.close()
    }
  }
  assert.deepEqual(proof.regular[0], proof.regular.at(-1), 'reversing the seek reproduces geometry and decoded pixels')
  const first = proof.regular[0]
  const withoutPaint = ({ points, positions, assignments }) => ({ points, positions, assignments })
  for (const variant of ['recolor', 'hidden', 'fill-counter']) {
    assert.deepEqual(withoutPaint(proof[variant][0]), withoutPaint(first))
    assert.notEqual(proof[variant][0].png, first.png)
  }
  assert.deepEqual(proof.transform[0].assignments, first.assignments, 'placement changes positions, not identities')
  assert.notDeepEqual(proof.transform[0].positions, first.positions)
  assert.notDeepEqual(
    proof.bold[0].assignments,
    first.assignments,
    'changing the font digest renews bound font geometry'
  )
  assert.notDeepEqual(proof.bold[0].positions, first.positions)
  assert.notEqual(proof.transform[0].png, first.png)
  assert.notEqual(proof.bold[0].png, first.png)
  const summary = Object.fromEntries(
    Object.entries(proof).map(([variant, result]) => [
      variant,
      Array.isArray(result) ? result.map(({ frame, counts, png }) => ({ frame, counts, png })) : result
    ])
  )
  writeFileSync(join(out, 'full-proof.json'), JSON.stringify(proof))
  console.log(JSON.stringify(summary))
} finally {
  await browser.close()
}
