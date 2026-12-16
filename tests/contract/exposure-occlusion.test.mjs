import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import test from 'node:test'
import { buildHyperframesArgv, compileAssembly, loadTheme, renderArtifact } from '@framegantry/sdk'

test('整景真浏览器先计算每个子帧的遮挡，再在线性空间合成曝光', { timeout: 60000 }, async () => {
  const root = process.cwd()
  const toolchainRoot = process.env.FRAMEGANTRY_OCCLUSION_TOOLCHAIN ?? root
  mkdirSync('out', { recursive: true })
  const project = mkdtempSync(resolve('out', 'exposure-occlusion-'))
  const componentDir = join(project, 'components/hud/occlusion-samples')
  mkdirSync(join(componentDir, 'src'), { recursive: true })
  const manifest = JSON.parse(
    readFileSync('tests/fixtures/component-roots/root-a/hud/local-badge/manifest.json', 'utf8')
  )
  manifest.id = 'hud.occlusion-samples'
  manifest.inputs = []
  manifest.themeTokens.consumes = ['color.surface', 'color.text']
  manifest.acceptance.colorDeviation.sampleRegions = []
  writeFileSync(join(componentDir, 'manifest.json'), JSON.stringify(manifest))
  writeFileSync(
    join(componentDir, 'src/index.ts'),
    `export default {
      mount(el, { dom }) {
        dom.box({ id: 'screen', x: 32, y: 0, w: 32, h: 64, background: 'color.surface' })
        dom.box({ id: 'late', x: 64, y: 0, w: 32, h: 64, background: 'color.text' })
      },
      drawAt(ctx) {
        const early = ctx.frameIndex < 1
        ctx.fill(early ? 'color.text' : 'color.surface')
        ctx.dom.get('late').set({ background: early ? 'color.surface' : 'color.text' })
        ctx.dom.get('screen').set({ opacity: early ? 1 : 0 })
      }
    }`
  )
  const themeId = 'dark-grid'
  const theme = loadTheme(root, themeId, toolchainRoot)
  assert.ok(theme)
  theme.semantic['color.surface'] = '#000000'
  theme.semantic['color.text'] = '#ffffff'
  const scene = {
    assemblyVersion: 'qpa/1.1.0',
    composition: { id: 'exposure-occlusion', width: 96, height: 64, durationFrames: 3, fps: 24, seed: 1 },
    theme: { base: themeId },
    components: [{ path: 'shapes', stage: 'dom', component: { id: manifest.id, version: manifest.version } }]
  }
  const outDir = join(project, 'render')
  const framesDir = join(outDir, 'frames')
  const { artifact, plan } = await compileAssembly(scene, {
    root: project,
    outDir,
    subframe: true,
    themeId,
    theme,
    toolchainRoot
  })
  const render = await renderArtifact(artifact, plan, {
    root,
    outDir,
    framesDir,
    workers: 1,
    envDrift: false,
    argv: buildHyperframesArgv({
      compositionFile: artifact.entry,
      outDir: framesDir,
      fps: 24,
      compositionWidth: 96,
      compositionHeight: 64,
      workers: 1,
      envDrift: false
    }),
    segments: [{ index: 0, start: 1, end: 1, frames: 1 }],
    exposure: { samples: 2, shutter: 1, authorized: true, shot: { start: 0, end: 3 } }
  })
  assert.equal(render.first.exitCode, 0)
  assert.equal(render.finalFrames.count, 1)
  assert.deepEqual(render.exposure?.plans[0]?.times, [0.75, 1.25])
  assert.equal(render.first.renderEnv.rasterBackend, 'chrome-gpu')
  const png = join(render.finalFrames.dir, 'frame_000001.png')
  const raw = spawnSync(
    'ffmpeg',
    ['-v', 'error', '-i', png, '-frames:v', '1', '-pix_fmt', 'rgba', '-f', 'rawvideo', 'pipe:1'],
    { maxBuffer: 30000 }
  )
  assert.ifError(raw.error)
  assert.equal(raw.status, 0, raw.stderr.toString())
  assert.equal(raw.stdout.length, 96 * 64 * 4)
  const pixel = (x) => Array.from(raw.stdout.subarray((32 * 96 + x) * 4, (32 * 96 + x) * 4 + 4))
  // The outer witnesses are each white in just one sample. It must not pass when
  // either sample is missing, both samples are snapped to one frame, or output is blank.
  assert.deepEqual(pixel(16), [188, 188, 188, 255], 'first sample witness')
  assert.deepEqual(pixel(80), [188, 188, 188, 255], 'second sample witness')
  // At the center: (black over white), then (transparent over black). The
  // independently averaged layers would leave 0.25 linear light (137 in sRGB).
  assert.deepEqual(pixel(48), [0, 0, 0, 255], 'occlusion must happen before averaging')
})
