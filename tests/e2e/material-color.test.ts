import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import test from 'node:test'
import { compositeMaterials, decodePng, upscaleNearest, uniqueColors, type MaterialScene } from '@framegantry/raster'

const root = fileURLToPath(new URL('../../', import.meta.url))

test('E2E-MATERIAL-01 renders two authored materials through the injected raster channel', () => {
  const scene: MaterialScene = {
    width: 90,
    height: 64,
    background: '#ffffff',
    subsamples: 4,
    layers: [
      {
        contour: [
          [4, 8],
          [39, 2],
          [48, 47],
          [35, 59],
          [7, 54]
        ],
        colors: ['#172b49', '#428ca4', '#d4edda'],
        direction: [0.15, 1],
        light: { direction: [1, -0.15], from: [-12, -8, 22], to: [22, 5, -12] }
      },
      {
        contour: [
          [42, 8],
          [75, 3],
          [84, 21],
          [88, 56],
          [53, 62]
        ],
        colors: ['#48246a', '#b06371', '#f9d294'],
        direction: [-0.35, 1],
        openings: [
          [
            [56, 18],
            [69, 19],
            [72, 34],
            [62, 35]
          ]
        ],
        light: { direction: [1, 0.22], from: [2, 21, -14], to: [-14, -5, 18] }
      }
    ]
  }
  const area = join(root, 'out/e2e')
  mkdirSync(area, { recursive: true })
  const dir = mkdtempSync(join(area, 'material-color-'))
  const component = join(dir, 'components/hud/local-badge')
  mkdirSync(join(component, 'src'), { recursive: true })
  const manifest = JSON.parse(
    readFileSync(join(root, 'tests/fixtures/component-roots/root-a/hud/local-badge/manifest.json'), 'utf8')
  )
  manifest.acceptance.colorDeviation.sampleRegions = []
  manifest.themeTokens.consumes = []
  writeFileSync(join(component, 'manifest.json'), JSON.stringify(manifest))
  const [base, facing] = scene.layers
  assert.ok(base && facing)
  const shape = {
    kind: 'shape',
    parts: [
      { id: 'facing', contour: facing.contour.map(([x, y]) => ({ x, y })) },
      { id: 'base', contour: base.contour.map(([x, y]) => ({ x, y })) }
    ],
    layers: [
      { order: 0, parts: ['base'] },
      { order: 1, parts: ['facing'] }
    ]
  }
  const materials = { base, facing }
  writeFileSync(
    join(component, 'src/index.ts'),
    `export default {
    mount(el, { raster, authoring }) {
      const solved = authoring.solve.shape(${JSON.stringify(shape)}, { frame: 0 })
      const materials = ${JSON.stringify(materials)}
      const layers = solved.layers.map(layer => ({
        ...materials[layer.id],
        contour: layer.contour.map(({ x, y }) => [x, y])
      }))
      const image = raster.upscale(raster.compositeMaterials({
        ...${JSON.stringify({ ...scene, layers: undefined })}, layers
      }), 4)
      const canvas = document.createElement('canvas')
      canvas.width = image.width
      canvas.height = image.height
      canvas.getContext('2d').putImageData(new ImageData(image.data, image.width, image.height), 0, 0)
      el.appendChild(canvas)
    },
    drawAt() {}
  }`
  )
  const project = JSON.parse(readFileSync(join(root, 'tests/fixtures/projects/custom-root.json'), 'utf8'))
  Object.assign(project, { width: scene.width * 4, height: scene.height * 4, durationFrames: 8 })
  // raster 沿用宿主既有的 Pixi 注入条件；本用例只采集 Pixi 节点开始前的帧。
  project.timeline.push({
    id: 'pixi',
    component: { id: 'atom.halftone', version: '1.0.0' },
    startFrame: 4,
    durationFrames: 4,
    slots: {}
  })
  const projectPath = join(dir, 'project.json')
  const output = join(dir, 'render')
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
      join(dir, 'components'),
      '--range',
      '0',
      '--format',
      'png-sequence',
      '--out',
      output
    ],
    { cwd: root, encoding: 'utf8', timeout: 120_000 }
  )
  assert.ifError(run.error)
  assert.ok(run.status === 0 || run.status === 12, run.stdout + run.stderr)
  const file = join(output, 'frames/frame_000001.png')
  const actual = decodePng(readFileSync(file))
  const expected = upscaleNearest(compositeMaterials(scene), 4)
  assert.equal(actual.width, expected.width)
  assert.equal(actual.height, expected.height)
  assert.deepEqual(actual.data, expected.data)
  assert.ok(uniqueColors(actual).count > 3700)
})
