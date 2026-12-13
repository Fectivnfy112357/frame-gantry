import assert from 'node:assert/strict'
import test from 'node:test'
import { spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { decodePng } from '@framegantry/raster'
import { illustrate, type IllustrationDesign } from '@framegantry/sdk'

test('E2E-ILLUSTRATION-01 受控 Pixi 纹理经装配 CLI 输出的首帧与 SDK 静帧相同', () => {
  const root = fileURLToPath(new URL('../../', import.meta.url))
  const area = join(root, 'out/e2e')
  mkdirSync(area, { recursive: true })
  const cwd = mkdtempSync(join(area, 'illustration-'))
  const design: IllustrationDesign = {
    subject: 'bust',
    width: 272,
    height: 340,
    pitch: 8,
    yaw: -37,
    tilt: 5,
    palette: 'plum',
    mood: 'joy'
  }
  const component = join(cwd, 'components/hud/local-badge')
  mkdirSync(join(component, 'src'), { recursive: true })
  const manifest = JSON.parse(
    readFileSync(join(root, 'tests/fixtures/component-roots/root-a/hud/local-badge/manifest.json'), 'utf8')
  )
  manifest.modality = 'pixi'
  manifest.capabilities.requiresPixi = true
  manifest.capabilities.requiresWebGL = true
  manifest.acceptance.colorDeviation.sampleRegions = []
  manifest.themeTokens.consumes = []
  writeFileSync(join(component, 'manifest.json'), JSON.stringify(manifest))
  writeFileSync(
    join(component, 'src/index.ts'),
    'export default { mount(el, {authoring,pixi}) { authoring.solve.illustrate(pixi, ' +
      JSON.stringify(design) +
      ') },drawAt(){} }'
  )
  writeFileSync(
    join(cwd, 'assembly.json'),
    JSON.stringify({
      assemblyVersion: 'qpa/1.1.0',
      composition: {
        id: 'illustration',
        width: design.width,
        height: design.height,
        durationFrames: 1,
        fps: 24,
        seed: 1
      },
      theme: { base: 'dark-grid' },
      components: [{ path: 'figure', component: { id: manifest.id, version: manifest.version }, stage: 'pixi' }]
    })
  )
  const child = spawnSync(
    process.execPath,
    [
      join(root, 'packages/sdk/cli/src/index.ts'),
      'render',
      '--assembly',
      'assembly.json',
      '--format',
      'png-sequence',
      '--out',
      'render'
    ],
    { cwd, encoding: 'utf8', timeout: 120000 }
  )
  assert.ifError(child.error)
  assert.equal(child.status, 12, child.stdout + child.stderr)
  const actual = decodePng(readFileSync(join(cwd, 'render/frames/frame_000001.png')))
  const expected = decodePng(illustrate(design))
  assert.equal(actual.width, design.width)
  assert.equal(actual.height, design.height)
  assert.deepEqual(actual.data, expected.data, 'browser frame differs from Node PNG at ' + cwd)
})
