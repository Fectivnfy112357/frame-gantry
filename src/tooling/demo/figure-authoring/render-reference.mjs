import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { basename, dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { build } from 'esbuild'
import { solveRibbons } from '../../../../packages/engine/authoring/src/figure/ribbon.ts'
import { solveFace } from '../../../../packages/engine/authoring/src/figure/face.ts'
import {
  compositeMaterials,
  crop,
  decodePng,
  encodePng,
  inspectMaterials,
  upscaleNearest
} from '../../../../packages/engine/raster/src/index.ts'
import { referenceMiku } from './reference-miku.mjs'

const root = fileURLToPath(new URL('../../../../', import.meta.url))
const stylePath = process.argv[2]
const fittedStyle = stylePath ? JSON.parse(readFileSync(stylePath, 'utf8')) : undefined
const out = join(
  root,
  'out/figure-authoring-probe',
  stylePath ? basename(dirname(stylePath)) + '-browser' : 'miku-face-balance'
)
const componentRoot = join(out, 'components')
const component = join(componentRoot, 'hud/local-badge')
const hash = (data) => createHash('sha256').update(data).digest('hex')
const solve = { ribbon: solveRibbons, face: solveFace }
const scene = referenceMiku(solve, fittedStyle)
const expected = compositeMaterials(scene)
const alternateStyle = { ...fittedStyle, shape: 'angular', yaw: -0.28, tilt: -2, gaze: 0.34, expression: 'calm' }
const alternate = referenceMiku(solve, alternateStyle)
const alternateImage = compositeMaterials(alternate)
mkdirSync(out, { recursive: true })
writeFileSync(join(out, 'preview.png'), encodePng(expected))
writeFileSync(join(out, 'preview-alternate.png'), encodePng(alternateImage))

const layer = (value, id) => value.layers.find((item) => item.id === id).contour
for (const id of ['face', 'left-eye', 'right-eye', 'nose', 'mouth']) {
  assert.notDeepEqual(layer(scene, id), layer(alternate, id), id + ' did not respond to a face edit')
}
assert.deepEqual(layer(scene, 'bangs'), layer(alternate, 'bangs'))
assert.deepEqual(layer(scene, 'tie'), layer(alternate, 'tie'))
assert.notEqual(hash(expected.data), hash(alternateImage.data))
const head = layer(scene, 'hair-mass')
const face = solveFace({ head })
const lookingRight = solveFace({ head, gaze: 0.65 })
assert.deepEqual(
  face.find(({ id }) => id === 'right-eye'),
  lookingRight.find(({ id }) => id === 'right-eye')
)
assert.notDeepEqual(
  face.find(({ id }) => id === 'right-eye-iris'),
  lookingRight.find(({ id }) => id === 'right-eye-iris')
)
assert.throws(() => solveFace({ head, yaw: 2 }), /expected a finite number/)
if (fittedStyle?.eyes?.form) {
  const eyes = fittedStyle.eyes
  const base = solveFace({ head, eyes: { ...eyes, form: { ...eyes.form, seat: 0 } } })
  const lowered = solveFace({ head, eyes: { ...eyes, form: { ...eyes.form, seat: 0.14 } } })
  const shape = (layers, id) => layers.find((item) => item.id === id).contour
  for (const id of ['left-eye', 'right-eye', 'left-eye-iris', 'right-eye-iris']) {
    assert.ok(
      Math.min(...shape(lowered, id).map(([, y]) => y)) > Math.min(...shape(base, id).map(([, y]) => y)),
      id + ' did not follow the eye seat'
    )
  }
  assert.deepEqual(shape(base, 'face'), shape(lowered, 'face'))
  assert.throws(() => solveFace({ head, eyes: { form: { innerTaper: 2 } } }), /expected a finite number/)
}

function visibleAreas(imageScene, ids) {
  return Object.fromEntries(
    ids.map((id) => {
      const { contribution } = inspectMaterials(imageScene, id)
      const area = contribution.reduce((total, weight) => total + weight, 0)
      assert.ok(area > 0, id + ' is lost in the final image')
      return [id, +area.toFixed(2)]
    })
  )
}

const eyes = ['left-eye-iris', 'right-eye-iris']
const features = visibleAreas(scene, [...eyes, 'tie', 'left-leg', 'right-leg', 'left-tail', 'right-tail'])
const alternateEyes = visibleAreas(alternate, eyes)

function measureFaceDetails(imageScene) {
  const groups = {
    upperLid: /-upper-lid$/,
    lashFan: /-lash-fan-\d$/,
    cheek: /^cheek-(light|shadow)-/,
    sideHair: /^jaw-hair-/
  }
  return Object.fromEntries(
    Object.entries(groups).map(([name, pattern]) => {
      const ids = imageScene.layers.map(({ id }) => id).filter((id) => pattern.test(id))
      const areas = ids.map((id) =>
        inspectMaterials(imageScene, id).contribution.reduce((total, weight) => total + weight, 0)
      )
      return [
        name,
        {
          generated: ids.length,
          visible: areas.filter((area) => area > 0).length,
          area: +areas.reduce((total, area) => total + area, 0).toFixed(2)
        }
      ]
    })
  )
}
// 两眼在同一个方向避让，关闭选项时保留作者声明的遮挡。
const testHead = [
  [0, 0],
  [100, 0],
  [100, 100],
  [0, 100]
]
const testFringe = {
  id: 'test-fringe',
  contour: [
    [0, 0],
    [100, 0],
    [100, 65],
    [0, 65]
  ]
}
const balancedFace = solveFace({ head: testHead, fringe: testFringe })
const intentionalCover = solveFace({ head: testHead, fringe: { ...testFringe, keepEyesVisible: false } })
const eyeBottom = (layers, id) => Math.max(...layers.find((item) => item.id === id).contour.map(([, y]) => y))
const offsets = eyes.map((id) => eyeBottom(balancedFace, id) - eyeBottom(intentionalCover, id))
assert.ok(offsets[0] > 0 && offsets[0] < 4 && Math.abs(offsets[0] - offsets[1]) < 0.0001)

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
        mount(el, { authoring, raster, slots }) {
          const style = slots.label === 'alternate' ? ${JSON.stringify(alternateStyle)} : ${JSON.stringify(fittedStyle)}
          const pixels = raster.compositeMaterials(referenceMiku(authoring.solve, style))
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
Object.assign(project, { width: scene.width, height: scene.height, durationFrames: 12 })
const first = project.timeline[0]
first.durationFrames = 4
project.timeline.push(
  { ...first, id: 'alternate', startFrame: 4, slots: { label: 'alternate' } },
  {
    id: 'pixi-support',
    component: { id: 'atom.halftone', version: '1.0.0' },
    startFrame: 8,
    durationFrames: 4,
    slots: {}
  }
)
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
    '0:7',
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
for (const [name, index, expectedImage] of [
  ['miku', '000001', expected],
  ['miku-alternate', '000005', alternateImage]
]) {
  const frame = readFileSync(join(browser, 'frames/frame_' + index + '.png'))
  const actual = decodePng(frame)
  assert.equal(actual.width, expectedImage.width)
  assert.equal(actual.height, expectedImage.height)
  assert.equal(hash(actual.data), hash(expectedImage.data))
  writeFileSync(join(out, name + '.png'), frame)
  writeFileSync(
    join(out, name + '-detail.png'),
    encodePng(upscaleNearest(crop(actual, { x: 117, y: 63, w: 92, h: 70 }), 5))
  )
}
const receipt = {
  dimensions: [expected.width, expected.height],
  browserExitCode: run.status,
  browserPixelsExact: ['miku', 'miku-alternate'],
  rgbaSha256: hash(expected.data),
  visibleArea: features,
  alternateEyes,
  faceDetails: fittedStyle?.eyes?.upperLid
    ? { initial: measureFaceDetails(scene), alternate: measureFaceDetails(alternate) }
    : undefined,
  fringeAvoidanceOffsets: offsets,
  checks: [
    'face pose and shape changed',
    'hair and body retained',
    'gaze moves iris without changing eyelids',
    'invalid yaw rejected'
  ]
}
writeFileSync(join(out, 'receipt.json'), JSON.stringify(receipt, null, 2) + '\n')
console.log(JSON.stringify(receipt, null, 2))
