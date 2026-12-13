import test from 'node:test'
import assert from 'node:assert/strict'
import { cpSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { resolve, join } from 'node:path'
import { PNG } from 'pngjs'
import { pooledSpawn } from '../helpers/render-lock.ts'

const cli = resolve('packages/sdk/cli/src/index.ts')
const hud = {
  path: 'context',
  stage: 'dom',
  component: { id: 'hud.status', version: '1.0.0' },
  startFrame: 0,
  durationFrames: 6,
  rect: { x: 0, y: 0, w: 640, h: 30 },
  slots: { label: 'RACE RESULTS' }
}
async function render(cwd: string, dir: string, components: object[], quality: object, flags: string[], duration = 6) {
  mkdirSync(dir, { recursive: true })
  const file = join(dir, 'assembly.json'),
    config = join(dir, 'quality.json')
  writeFileSync(
    file,
    JSON.stringify({
      assemblyVersion: 'qpa/1.1.0',
      composition: { id: 'quality-test', width: 640, height: 360, fps: 24, durationFrames: duration, seed: 7 },
      theme: { base: 'dark-grid' },
      components
    })
  )
  writeFileSync(config, JSON.stringify(quality))
  const result = await pooledSpawn(
    process.execPath,
    [cli, 'render', '--assembly', file, '--quality', config, '--out', dir, '--json', ...flags],
    { cwd, encoding: 'utf8', timeout: 180000 }
  )
  const log = String(result.stdout).trim().split('\n').at(-1)!
  assert.equal(result.status, 12, String(result.stderr) + log.slice(-1000))
  const payload = JSON.parse(log)
  assert.equal(payload.frames, duration)
  assert.equal(payload.deliverable, false)
  return payload
}
test('GR-ASM-CHECK 开发入口实际执行五段，发布独立', async () => {
  const p = await render(
    process.cwd(),
    resolve('out/gates/check-audio'),
    [{ ...hud, durationFrames: 48 }],
    { audio: { src: 'tests/fixtures/assets/tone-440-6s.wav', lufs: -18, truePeakDbtp: -1, toleranceLu: 1 } },
    ['--check', '--format', 'mp4'],
    48
  )
  assert.deepEqual(new Set(p.verdicts.map((v: { stage: string }) => v.stage)), new Set(['A', 'B', 'C', 'M', 'P']))
  assert.deepEqual(
    p.verdicts.filter((v: { status: string }) => v.status !== 'pass'),
    []
  )
})
test('GR-G20-PIXELS 真实栅格渐变与扩散限色，混合 DOM 隔离保留透明区', async () => {
  mkdirSync('out/gates', { recursive: true })
  const cwd = mkdtempSync(resolve('out/gates/project-colors-'))
  const dest = join(cwd, 'components/atoms/swatch')
  cpSync('components/atoms/dither', dest, { recursive: true })
  const file = join(dest, 'manifest.json')
  const manifest = JSON.parse(readFileSync(file, 'utf8'))
  manifest.id = 'atom.swatch'
  const from = 'raster.palette.paper',
    to = 'raster.palette.ink'
  for (const mode of ['ramp', 'diffusion']) {
    manifest.acceptance.colorDeviation.sampleRegions = [
      {
        id: 'sample',
        frames: 'all',
        rect: { x: 0, y: 60, width: 640, height: 120 },
        expect: mode === 'ramp' ? { kind: 'ramp', from, to } : { kind: 'palette', tokens: [from, to] }
      }
    ]
    writeFileSync(file, JSON.stringify(manifest))
    const main = {
      ...hud,
      path: 'main',
      stage: 'pixi',
      component: { id: manifest.id, version: manifest.version },
      rect: { x: 0, y: 60, w: 640, h: 120 },
      slots: { mode }
    }
    const p = await render(
      cwd,
      join(cwd, mode),
      [main, hud],
      { isolatePath: 'main', colors: { 'atom.swatch@1.0.0#sample': { axis: 'x', maxDelta: 1, maxOutlierRatio: 0 } } },
      []
    )
    assert.equal(p.colors[0].status, 'pass')
    const png = PNG.sync.read(readFileSync(join(p.framesDir, 'frame_000001.png')))
    assert.equal(png.data[3], 0)
    assert.equal(png.data[100 * 640 * 4 + 3], 255)
  }
})

test('GN-ASM-PNG 无封装和音轨时不得标成媒体检查通过', async () => {
  const p = await render(process.cwd(), resolve('out/gates/check-development'), [hud], {}, ['--check'])
  assert.deepEqual(
    p.verdicts
      .filter((v: { status: string }) => v.status !== 'pass')
      .map((v: { ruleId: string; status: string }) => [v.ruleId, v.status]),
    [
      ['G17/INT-NO-MEDIA', 'not-implemented'],
      ['G21/AUD-NOT-APPLICABLE', 'not-implemented']
    ]
  )
})
