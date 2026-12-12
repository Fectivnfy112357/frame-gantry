import { eyeStudy, poses, subjects } from './eye-studies.mjs'
import { createImage, halftone } from '../../../../packages/engine/raster/src/browser.ts'
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs'
import { spawnSync } from 'node:child_process'
import assert from 'node:assert/strict'
import { PNG } from 'pngjs'
import { illustration, renderCel } from '../../../../packages/engine/authoring/src/figure/illustration.ts'
import { compositeMaterials } from '../../../../packages/engine/raster/src/material.ts'
import { design, alternate } from './design.mjs'
import { studies } from './studies.mjs'
import { portraits } from './drift.mjs'
const [label, variant, scaleText = '4', mode = 'chrome'] = process.argv.slice(2)
assert.match(label, /^[a-z0-9-]+$/)
assert.ok(mode === 'node' || mode === 'chrome')
const scale = Number(scaleText)
const [subject, framing, pose] = variant.split('/')
const closeup =
  Object.hasOwn(subjects, subject) && ['head', 'face', 'eye', 'full'].includes(framing) && Object.hasOwn(poses, pose)
    ? eyeStudy(subject, framing, pose)
    : null
const bust = ['bust', 'spatial'].includes(variant)
  ? { subject: 'bust', ...(variant === 'spatial' ? { model: 'spatial' } : {}), width: 140 * scale, height: 175 * scale }
  : null
const floating = Object.hasOwn(portraits, variant) ? portraits[variant] : null
const sample = floating ?? (Object.hasOwn(studies, variant) ? studies[variant] : null)
assert.ok(bust || closeup || sample || ['alternate', 'sing', 'rest'].includes(variant))
assert.ok(Number.isInteger(scale) && scale > 0 && scale <= 8)
if (mode === 'chrome') assert.ok(scale % 2 === 0, 'the Chrome project requires even dimensions')
const spec =
  bust ??
  closeup ??
  (floating
    ? { ...floating, width: 196 * scale, height: 117 * scale }
    : sample
      ? { ...sample, width: scale * 154, height: scale * 155 }
      : {
          ...(variant === 'alternate' ? alternate : { ...design, gesture: variant }),
          width: 171 * scale,
          height: 241 * scale
        })
const base = 'out/cel/' + label
mkdirSync('out/cel', { recursive: true })
mkdirSync(base)
const start = performance.now()
const scene = illustration(spec)
const computed = performance.now()
const node = {
  width: scene.width,
  height: scene.height,
  data: Buffer.from(renderCel(scene, { compositeMaterials, create: createImage, halftone }))
}
const save = (name, value) => writeFileSync(base + '/' + name, JSON.stringify(value, null, 2))
if (bust || floating || closeup)
  save('timing.json', {
    layers: scene.layers.length,
    vertices: scene.layers.reduce((s, l) => s + l.contour.length, 0),
    solveMs: computed - start,
    renderMs: performance.now() - computed
  })
save('design.json', spec)
save('rig.json', { joints: scene.joints, layers: scene.layers.length, bounds: scene.bounds })
writeFileSync(
  base + '/node.png',
  PNG.sync.write({ width: node.width, height: node.height, data: Buffer.from(node.data) })
)
if (mode === 'node') process.exit(0)
const root = base + '/components/hud/local-badge'
mkdirSync(root + '/src', { recursive: true })
const load = (p) => JSON.parse(readFileSync('tests/fixtures/' + p))
const manifest = load('component-roots/root-a/hud/local-badge/manifest.json')
manifest.themeTokens.consumes = []
manifest.acceptance.colorDeviation.sampleRegions = []
save('components/hud/local-badge/manifest.json', manifest)
const client = `const design = ${JSON.stringify(spec, null, 2)}
export default {
  mount(el, { authoring, raster }) {
    authoring.solve.illustrate(el, raster, design)
  },
  drawAt() {}
}
`
writeFileSync(root + '/src/index.ts', client)
const project = load('projects/custom-root.json')
project.width = spec.width
project.height = spec.height
project.timeline[0].durationFrames = 4
project.timeline.push({
  id: 'pixi-support',
  component: { id: 'atom.halftone', version: '1.0.0' },
  startFrame: 4,
  durationFrames: 4,
  slots: {}
})
save('project.json', project)
const r = spawnSync(
  process.execPath,
  [
    '--experimental-strip-types',
    'packages/sdk/cli/src/index.ts',
    'render',
    '--project',
    base + '/project.json',
    '--components-dir',
    base + '/components',
    '--range',
    '0',
    '--format',
    'png-sequence',
    '--out',
    base + '/browser'
  ],
  { encoding: 'utf8', timeout: 120000 }
)
writeFileSync(base + '/browser.log', r.stdout + r.stderr)
assert.ifError(r.error)
assert.ok([0, 12].includes(r.status), r.stdout + r.stderr)
const log = readFileSync(base + '/browser/hyperframes.log', 'utf8')
assert.doesNotMatch(log, /PAGEERROR|mount failed/)
const frame = readFileSync(base + '/browser/frames/frame_000001.png')
const png = PNG.sync.read(frame)
assert.equal(png.width, node.width)
assert.equal(png.height, node.height)
let delta = 0
for (let i = 0; i < png.data.length; i += 4) if (png.data.readUInt32LE(i) !== node.data.readUInt32LE(i)) delta++
writeFileSync(base + '/chrome.png', frame)
const report = { cli: r.status, delta, layers: scene.layers.length }
save('receipt.json', report)
console.log(report)
assert.equal(delta, 0)
