import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { build } from 'esbuild'
import { solveRibbons } from '../../../../packages/engine/authoring/src/figure/ribbon.ts'
import {
  compositeMaterials,
  decodePng,
  encodePng,
  inspectMaterials
} from '../../../../packages/engine/raster/src/index.ts'
import { referenceMiku } from './reference-miku.mjs'

const root = fileURLToPath(new URL('../../../../', import.meta.url))
const out = join(root, 'out/figure-authoring-probe/miku-reference')
const componentRoot = join(out, 'components')
const component = join(componentRoot, 'hud/local-badge')
const hash = (data) => createHash('sha256').update(data).digest('hex')
const scene = referenceMiku(solveRibbons)
const expected = compositeMaterials(scene)
mkdirSync(out, { recursive: true })
writeFileSync(join(out, 'preview.png'), encodePng(expected))

const features = Object.fromEntries(
  ['left-eye-iris', 'right-eye-iris', 'tie', 'left-leg', 'right-leg', 'left-tail', 'right-tail'].map((id) => {
    const { contribution } = inspectMaterials(scene, id)
    const area = contribution.reduce((total, weight) => total + weight, 0)
    assert.ok(area > 0, id + ' is lost in the final image')
    return [id, +area.toFixed(2)]
  })
)

mkdirSync(join(component, 'src'), { recursive: true })
const manifest = JSON.parse(
  readFileSync(join(root, 'tests/fixtures/component-roots/root-a/hud/local-badge/manifest.json'), 'utf8')
)
manifest.acceptance.colorDeviation.sampleRegions = []
manifest.themeTokens.consumes = []
writeFileSync(join(component, 'manifest.json'), JSON.stringify(manifest))
const bundled = await build({
  stdin: {
    resolveDir: fileURLToPath(new URL('.', import.meta.url)),
    contents: `
      import { referenceMiku } from './reference-miku.mjs'
      export default {
        mount(el, { authoring, raster }) {
          const pixels = raster.compositeMaterials(referenceMiku(authoring.solve.ribbon))
          const canvas = document.createElement('canvas')
          canvas.width = pixels.width
          canvas.height = pixels.height
          canvas.getContext('2d').putImageData(new ImageData(pixels.data, pixels.width, pixels.height), 0, 0)
          el.appendChild(canvas)
        },
        drawAt() {}
      }`
  },
  write: false,
  bundle: true,
  format: 'esm'
})
writeFileSync(join(component, 'src/index.ts'), bundled.outputFiles[0].text)
const project = JSON.parse(readFileSync(join(root, 'tests/fixtures/projects/custom-root.json'), 'utf8'))
Object.assign(project, { width: scene.width, height: scene.height })
project.timeline[0].durationFrames = 4
project.timeline.push({
  id: 'pixi-support',
  component: { id: 'atom.halftone', version: '1.0.0' },
  startFrame: 4,
  durationFrames: 4,
  slots: {}
})
const projectPath = join(out, 'project.json')
const browser = join(out, 'browser')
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
    componentRoot,
    '--range',
    '0',
    '--format',
    'png-sequence',
    '--out',
    browser
  ],
  { cwd: root, encoding: 'utf8', timeout: 120_000 }
)
writeFileSync(join(out, 'browser.log'), run.stdout + run.stderr)
assert.ifError(run.error)
assert.ok(run.status === 0 || run.status === 12, 'render exited ' + run.status + ', see browser.log')
const frame = readFileSync(join(browser, 'frames/frame_000001.png'))
const actual = decodePng(frame)
assert.equal(actual.width, expected.width)
assert.equal(actual.height, expected.height)
assert.equal(hash(actual.data), hash(expected.data))
writeFileSync(join(out, 'miku.png'), frame)
const receipt = {
  dimensions: [actual.width, actual.height],
  browserExitCode: run.status,
  browserPixelsExact: true,
  rgbaSha256: hash(actual.data),
  visibleArea: features
}
writeFileSync(join(out, 'receipt.json'), JSON.stringify(receipt, null, 2) + '\n')
console.log(JSON.stringify(receipt, null, 2))
