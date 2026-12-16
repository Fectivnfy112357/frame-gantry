import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import type { RibbonScene } from '@framegantry/authoring'
import { solveRibbons } from '../../packages/engine/authoring/src/geometry/ribbon.ts'
import test from 'node:test'
import { compositeMaterials, decodePng, upscaleNearest, uniqueColors, type MaterialScene } from '@framegantry/raster'

const root = fileURLToPath(new URL('../../', import.meta.url))

test('E2E-MATERIAL-01 renders ribbons, material bands and contact shadows through the injected SDK', () => {
  const geometry = {
    anchors: {
      top: { x: 22, y: 5 },
      bend: { x: 27, y: 29 },
      end: { x: 29, y: 59 },
      wing: { x: 75, y: 11 },
      tip: { x: 73, y: 58 }
    },
    pieces: [
      {
        id: 'base',
        through: ['top', 'bend', 'end'],
        widths: [
          [17, 18],
          [22, 20],
          [18, 17]
        ]
      },
      { id: 'seam', ribbon: 'base', along: [0.1, 0.91], across: [0.15, 0.3] },
      {
        id: 'facing',
        through: [{ ribbon: 'base', at: 0.36, across: 0.03 }, 'wing', 'tip'],
        widths: [
          [7, 6],
          [16, 12],
          [14, 9]
        ]
      }
    ]
  } satisfies RibbonScene
  const materials = {
    base: {
      colors: ['#172b49', '#428ca4', '#d4edda'],
      direction: [0.15, 1],
      light: { direction: [1, -0.15], from: [-12, -8, 22], to: [22, 5, -12] },
      contactShadow: { from: 'facing', radius: 6, strength: 0.6 }
    },
    seam: { colors: ['#36869f66', '#d4edda99'] },
    facing: {
      colors: ['#48246a', '#b06371', '#f9d294'],
      direction: [-0.35, 1],
      openings: [
        [
          [53, 21],
          [68, 19],
          [67, 31],
          [58, 34]
        ]
      ],
      light: { direction: [1, 0.22], from: [2, 21, -14], to: [-14, -5, 18] }
    }
  } as const
  const solved = solveRibbons(geometry)
  const contour = (id: string) => solved.find((piece) => piece.id === id)!.contour.map(({ x, y }) => [x, y] as const)
  const scene: MaterialScene = {
    width: 90,
    height: 64,
    background: '#ffffff',
    subsamples: 4,
    layers: solved.map(({ id, clipTo }) => ({
      id,
      ...materials[id as keyof typeof materials],
      contour: contour(id),
      clipTo
    }))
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
  manifest.modality = 'pixi'
  Object.assign(manifest.capabilities, { requiresPixi: true, requiresWebGL: true })
  writeFileSync(join(component, 'manifest.json'), JSON.stringify(manifest))
  writeFileSync(
    join(component, 'src/index.ts'),
    `export default {
    mount(el, { raster, authoring,pixi }) {
      const solved = authoring.solve.ribbon(${JSON.stringify(geometry)})
      const materials = ${JSON.stringify(materials)}
      const contour = id => solved.find(piece => piece.id === id).contour.map(({ x, y }) => [x, y])
      const layers = solved.map(layer => ({
        id: layer.id,
        ...materials[layer.id],
        contour: contour(layer.id),
        clipTo: layer.clipTo
      }))
      const image = raster.upscale(raster.compositeMaterials({
        ...${JSON.stringify({ ...scene, layers: undefined })}, layers
      }), 4)
      pixi.texture({width:image.width,height:image.height,x:0,y:0}).commit(image)
    },
    drawAt() {}
  }`
  )
  const doc = {
    assemblyVersion: 'qpa/1.1.0',
    composition: {
      id: 'materials',
      width: scene.width * 4,
      height: scene.height * 4,
      durationFrames: 1,
      fps: 24,
      seed: 5
    },
    theme: { base: 'dark-grid' },
    components: [
      {
        path: 'badge',
        component: { id: manifest.id, version: manifest.version },
        stage: 'pixi',
        slots: { label: 'LOCAL' }
      }
    ]
  }
  const output = join(dir, 'render')
  writeFileSync(join(dir, 'assembly.json'), JSON.stringify(doc))
  const run = spawnSync(
    process.execPath,
    [
      '--experimental-strip-types',
      join(root, 'packages/sdk/cli/src/index.ts'),
      'render',
      '--assembly',
      'assembly.json',
      '--format',
      'png-sequence',
      '--out',
      output
    ],
    { cwd: dir, encoding: 'utf8', timeout: 120_000 }
  )
  assert.ifError(run.error)
  assert.ok(run.status === 0 || run.status === 12, run.stdout + run.stderr)
  const file = join(output, 'frames/frame_000001.png')
  const actual = decodePng(readFileSync(file))
  const expected = upscaleNearest(compositeMaterials(scene), 4)
  assert.equal(actual.width, expected.width)
  assert.equal(actual.height, expected.height)
  assert.deepEqual(actual.data, expected.data)
  assert.ok(uniqueColors(actual).count > 2000)
})
