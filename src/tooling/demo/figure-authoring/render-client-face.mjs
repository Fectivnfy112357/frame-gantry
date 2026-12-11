import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { build } from 'esbuild'
import {
  createImage,
  crop,
  decodePng,
  encodePng,
  sampleGrid,
  upscaleNearest
} from '../../../../packages/engine/raster/src/index.ts'

const [reference, previous] = process.argv.slice(2)
assert.ok(reference && previous, 'Usage: render-client-face.mjs <reference.png> <previous.png>')
const root = fileURLToPath(new URL('../../../../', import.meta.url))
const here = fileURLToPath(new URL('.', import.meta.url))
const out = join(root, 'out/figure-authoring-probe/client-face')
const components = join(out, 'components')
const component = join(components, 'hud/local-badge')
const frames = join(out, 'browser')
const artwork = readFileSync(join(here, 'client-face.svg'), 'utf8')
assert.ok(!/<image\b|data:image/i.test(artwork), 'client artwork must use vector paths')
mkdirSync(join(component, 'src'), { recursive: true })
const manifest = JSON.parse(
  readFileSync(join(root, 'tests/fixtures/component-roots/root-a/hud/local-badge/manifest.json'), 'utf8')
)
manifest.acceptance.colorDeviation.sampleRegions = []
manifest.themeTokens.consumes = []
writeFileSync(join(component, 'manifest.json'), JSON.stringify(manifest))

const bundled = await build({
  stdin: {
    resolveDir: here,
    contents: `
      import { referenceMiku } from './reference-miku.mjs'
      export default {
        mount(el, { authoring, raster }) {
          const body = referenceMiku({ ribbon: authoring.solve.ribbon, face: () => [] })
          const headStart = body.layers.findIndex(layer => layer.id === 'hair-mass-dark')
          const pixels = raster.compositeMaterials({ ...body, layers: body.layers.slice(0, headStart) })
          const canvas = document.createElement('canvas')
          canvas.width = pixels.width
          canvas.height = pixels.height
          canvas.getContext('2d').putImageData(new ImageData(pixels.data, pixels.width, pixels.height), 0, 0)
          const head = new DOMParser().parseFromString(${JSON.stringify(artwork)}, 'image/svg+xml').documentElement
          head.style.position = 'absolute'
          head.style.inset = '0'
          el.append(canvas, head)
        },
        drawAt() {}
      }
    `
  },
  bundle: true,
  write: false,
  format: 'esm'
})
writeFileSync(join(component, 'src/index.ts'), bundled.outputFiles[0].text)

const project = JSON.parse(readFileSync(join(root, 'tests/fixtures/projects/custom-root.json'), 'utf8'))
Object.assign(project, { width: 352, height: 558 })
project.timeline[0].durationFrames = 4
project.timeline.push({
  id: 'pixi-support',
  component: { id: 'atom.halftone', version: '1.0.0' },
  startFrame: 4,
  durationFrames: 4,
  slots: {}
})
const projectPath = join(out, 'project.json')
writeFileSync(projectPath, JSON.stringify(project))
const run = spawnSync(
  process.execPath,
  [
    '--experimental-strip-types',
    'packages/sdk/cli/src/index.ts',
    'render',
    '--project',
    projectPath,
    '--components-dir',
    components,
    '--range',
    '0',
    '--format',
    'png-sequence',
    '--out',
    frames
  ],
  { cwd: root, encoding: 'utf8', timeout: 120_000 }
)
writeFileSync(join(out, 'browser.log'), run.stdout + run.stderr)
assert.ifError(run.error)
assert.ok(run.status === 0 || run.status === 12, 'render exited ' + run.status + ', see browser.log')
const png = readFileSync(join(frames, 'frames/frame_000001.png'))
writeFileSync(join(out, 'miku.png'), png)
const actual = decodePng(png)
const target = decodePng(readFileSync(reference))
const baseline = decodePng(readFileSync(previous))
for (const { width, height } of [actual, target, baseline]) {
  assert.equal(width, 352)
  assert.equal(height, 558)
}

const box = { x: 124, y: 48, w: 82, h: 84 }
const panel = createImage(box.w * 3 + 8, box.h, [255, 255, 255, 255])
for (const [i, image] of [target, baseline, actual].entries()) {
  const detail = crop(image, box)
  for (let y = 0; y < box.h; y++) {
    panel.data.set(detail.data.subarray(y * box.w * 4, (y + 1) * box.w * 4), (y * panel.width + i * (box.w + 4)) * 4)
  }
}
writeFileSync(join(out, 'face-comparison.png'), encodePng(upscaleNearest(panel, 5)))
writeFileSync(join(out, 'face.png'), encodePng(upscaleNearest(crop(actual, box), 6)))

const grid = { cell: 2, anchor: [0, 0] }
const regions = {
  hair: [{ x: 130, y: 53, w: 62, h: 36 }],
  brows: [
    { x: 144, y: 92, w: 14, h: 6 },
    { x: 168, y: 88, w: 14, h: 6 }
  ],
  face: [{ x: 132, y: 80, w: 72, h: 52 }],
  eyes: [{ x: 144, y: 92, w: 40, h: 18 }],
  chin: [{ x: 148, y: 110, w: 44, h: 18 }]
}
function compare(windows, image) {
  let delta = 0
  let channels = 0
  for (const zone of windows) {
    const a = sampleGrid(target, zone, grid, 'area').color
    const b = sampleGrid(image, zone, grid, 'area').color
    for (let i = 0; i < a.length; i++) if (i % 4 !== 3) delta += Math.abs(a[i] - b[i])
    channels += a.length * 0.75
  }
  return +((delta * 100) / (channels * 255)).toFixed(3)
}
const report = {
  resolution: [actual.width, actual.height],
  browserExitCode: run.status,
  scores: Object.fromEntries(
    Object.entries(regions).map(([name, zone]) => [
      name,
      { baseline: compare(zone, baseline), clientFace: compare(zone, actual) }
    ])
  )
}
writeFileSync(join(out, 'receipt.json'), JSON.stringify(report, null, 2) + '\n')
console.log(JSON.stringify(report, null, 2))
