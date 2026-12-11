import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { performance } from 'node:perf_hooks'
import { fileURLToPath } from 'node:url'
import { build } from 'esbuild'
import { solveRibbons } from '../../../../packages/engine/authoring/src/figure/ribbon.ts'
import {
  compositeMaterials,
  decodePng,
  encodePng,
  inspectMaterials,
  uniqueColors,
  upscaleNearest
} from '../../../../packages/engine/raster/src/index.ts'
import { courier, mage, miku } from './figures.mjs'
import { layoutFigure } from './layout.mjs'

const root = fileURLToPath(new URL('../../../../', import.meta.url))
const sourceDir = fileURLToPath(new URL('.', import.meta.url))
const out = join(root, 'out/figure-authoring-probe')
const figures = { courier, mage, miku }
const frame = { width: 104, height: 148 }
const fineFrame = { width: frame.width * 2, height: frame.height * 2 }
const scale = 4
const receipt = {}
const expected = new Map()
const sum = (values) => values.reduce((total, value) => total + value, 0)
const hash = (bytes) => createHash('sha256').update(bytes).digest('hex')

function coverageOverlap(scene, first, second) {
  const mask = (id) =>
    inspectMaterials({ ...scene, layers: scene.layers.filter((layer) => layer.id === id) }, id).contribution
  const a = mask(first)
  const b = mask(second)
  return sum(a.map((value, index) => Math.min(value, b[index])))
}

mkdirSync(out, { recursive: true })
for (const [name, spec] of Object.entries(figures)) {
  const start = performance.now()
  const scene = layoutFigure(spec, frame, solveRibbons)
  const image = compositeMaterials(scene)
  const milliseconds = Math.round(performance.now() - start)
  const zoom = upscaleNearest(image, scale)
  writeFileSync(join(out, name + '.png'), encodePng(zoom))

  const eyeLayers = ['eye-left-iris', 'eye-right-iris', 'eye-left-glint', 'eye-right-glint']
  const features = Object.fromEntries(
    eyeLayers.map((id) => [id, +sum(inspectMaterials(scene, id).contribution).toFixed(2)])
  )
  assert.ok(
    eyeLayers.every((id) => features[id] > 0),
    'lost eye detail in ' + name
  )

  const eye = 'eye-left-iris'
  const masked = inspectMaterials(scene, eye)
  const isolated = {
    ...scene,
    layers: scene.layers.map((layer) => (layer.id === eye ? { ...layer, clipTo: undefined } : layer))
  }
  const unmasked = inspectMaterials(isolated, eye)
  const leaked = sum(unmasked.contribution.map((value, index) => (masked.contribution[index] === 0 ? value : 0)))
  assert.ok(leaked > 0, 'unclipping the iris should create a visible leak')

  // 故障样本使用真实合成与可见归属，单纯有该图层仍然会失败。
  const blind = {
    ...scene,
    layers: [
      ...scene.layers,
      { id: 'cover-face', contour: scene.layers.find((layer) => layer.id === 'face').contour, colors: ['#ffffff'] }
    ]
  }
  const hidden = sum(inspectMaterials(blind, eye).contribution)
  assert.equal(hidden, 0)

  // 同一个声明改变画幅和姿态。断言局部附着几何和成像同时改变。
  const wide = layoutFigure(spec, { width: 148, height: 148 }, solveRibbons)
  const wideImage = compositeMaterials(wide)
  for (let y = 0; y < frame.height; y++) {
    const start = y * frame.width * 4
    const offset = (y * wide.width + 22) * 4
    assert.deepEqual(
      wideImage.data.subarray(offset, offset + frame.width * 4),
      image.data.subarray(start, start + frame.width * 4)
    )
  }
  const gesture = { ...spec, pose: { ...spec.pose, gesture: 1.35, turn: -0.48, gaze: 0.55 } }
  const movedScene = layoutFigure(gesture, frame, solveRibbons)
  const joints = [
    ['arm--1', 'coat'],
    ['arm-1', 'coat'],
    ['hand--1', 'arm--1'],
    ['hand-1', 'arm-1']
  ]
  const minJointOverlap = Math.min(
    ...[scene, movedScene].flatMap((current) => joints.map(([a, b]) => coverageOverlap(current, a, b)))
  )
  assert.ok(minJointOverlap > 0, 'disconnected sleeves or cuffs in ' + name)
  for (const id of ['hand-1', 'arm-1', 'eye-left-iris']) {
    assert.notDeepEqual(
      scene.layers.find((layer) => layer.id === id).contour,
      movedScene.layers.find((layer) => layer.id === id).contour
    )
  }
  const moved = compositeMaterials(movedScene)
  assert.notEqual(hash(moved.data), hash(image.data))
  const fineScene = layoutFigure(spec, fineFrame, solveRibbons)
  if (spec.margin !== undefined) {
    for (const layer of fineScene.layers) {
      assert.ok(
        layer.contour.every(([x, y]) => x >= 1 && y >= 1 && x < fineFrame.width - 1 && y < fineFrame.height - 1),
        layer.id + ' reaches the edge of the frame'
      )
    }
  }
  const fine = compositeMaterials(fineScene)
  const noseLight = sum(inspectMaterials(fineScene, 'nose-light').contribution)
  assert.ok(noseLight > 0)
  const expanded = upscaleNearest(wideImage, scale)
  writeFileSync(join(out, name + '-wide.png'), encodePng(expanded))
  writeFileSync(join(out, name + '-pose.png'), encodePng(upscaleNearest(moved, scale)))
  const fineImage = upscaleNearest(fine, scale / 2)
  expected.set(name, fineImage)
  writeFileSync(join(out, name + '-fine.png'), encodePng(fineImage))
  receipt[name] = {
    layers: scene.layers.length,
    colors: uniqueColors(image).count,
    features,
    unclippedLeak: +leaked.toFixed(2),
    hiddenIris: hidden,
    nodeRenderMs: milliseconds,
    wideCenterExact: true,
    nativeFineSize: [fine.width, fine.height],
    noseLight: +noseLight.toFixed(2),
    minimumJointOverlap: +minJointOverlap.toFixed(2),
    changedAttachments: ['hand-1', 'arm-1', 'eye-left-iris']
  }
}

if (process.argv.includes('--browser')) {
  const componentRoot = join(out, 'components')
  const component = join(componentRoot, 'hud/local-badge')
  mkdirSync(join(component, 'src'), { recursive: true })
  const manifest = JSON.parse(
    readFileSync(join(root, 'tests/fixtures/component-roots/root-a/hud/local-badge/manifest.json'), 'utf8')
  )
  manifest.acceptance.colorDeviation.sampleRegions = []
  manifest.themeTokens.consumes = []
  writeFileSync(join(component, 'manifest.json'), JSON.stringify(manifest))
  const bundled = await build({
    stdin: {
      resolveDir: sourceDir,
      contents: `
      import { courier, mage, miku } from './figures.mjs'
      import { layoutFigure } from './layout.mjs'
      const figures = { courier, mage, miku }
      export default {
        mount(el, { authoring, raster, slots }) {
          const scene = layoutFigure(figures[slots.label], ${JSON.stringify(fineFrame)}, authoring.solve.ribbon)
          const pixels = raster.upscale(raster.compositeMaterials(scene), ${scale / 2})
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
  Object.assign(project, { width: frame.width * scale, height: frame.height * scale, durationFrames: 16 })
  const first = project.timeline[0]
  first.durationFrames = 4
  first.slots.label = 'courier'
  project.timeline.push(
    { ...first, id: 'second', startFrame: 4, slots: { label: 'mage' } },
    { ...first, id: 'third', startFrame: 8, slots: { label: 'miku' } },
    {
      id: 'pixi-support',
      component: { id: 'atom.halftone', version: '1.0.0' },
      startFrame: 12,
      durationFrames: 4,
      slots: {}
    }
  )
  const projectPath = join(out, 'project.json')
  const output = join(out, 'browser')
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
      '0:11',
      '--format',
      'png-sequence',
      '--out',
      output
    ],
    { cwd: root, encoding: 'utf8', timeout: 120_000 }
  )
  writeFileSync(join(out, 'browser.log'), run.stdout + run.stderr)
  assert.ifError(run.error)
  assert.ok(run.status === 0 || run.status === 12, 'render exited ' + run.status + ', see browser.log')
  const verdicts = JSON.parse(readFileSync(join(output, 'verdicts.json'), 'utf8'))
  receipt.browserVerdicts = verdicts.reduce((counts, verdict) => {
    counts[verdict.status] = (counts[verdict.status] ?? 0) + 1
    return counts
  }, {})
  for (const [name, index] of [
    ['courier', 1],
    ['mage', 5],
    ['miku', 9]
  ]) {
    const file = join(output, 'frames', 'frame_' + String(index).padStart(6, '0') + '.png')
    const actual = decodePng(readFileSync(file))
    assert.equal(hash(actual.data), hash(expected.get(name).data), name + ' browser vs Node RGBA')
    receipt[name].browserPixelsExact = true
  }
  receipt.browserExitCode = run.status
}
writeFileSync(join(out, 'receipt.json'), JSON.stringify(receipt, null, 2) + '\n')
console.log(JSON.stringify(receipt, null, 2))
