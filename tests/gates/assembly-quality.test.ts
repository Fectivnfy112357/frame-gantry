import test from 'node:test'
import assert from 'node:assert/strict'
import { symlinkSync, cpSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { resolve, join } from 'node:path'
import { execFileSync } from 'node:child_process'
import { PNG } from 'pngjs'
import { pooledSpawn } from '../helpers/render-lock.ts'

mkdirSync('out/gates', { recursive: true })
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
async function render(
  cwd: string,
  dir: string,
  components: object[],
  quality: object,
  flags: string[],
  duration = 6,
  expected = 12,
  expectedFrames = duration
) {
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
  assert.equal(result.status, expected, String(result.stderr) + log.slice(-1000))
  const payload = JSON.parse(log)
  assert.deepEqual(JSON.parse(readFileSync(join(dir, 'verdicts.json'), 'utf8')), payload.verdicts)
  assert.equal(payload.exitCode, expected)
  assert.equal(payload.frames, expectedFrames)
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

for (const [name, mode, length, failures] of [
  ['GR-G20-MULTI 两次短动画的效果统计独立', 'ordered', 2, []],
  ['GT-G19-RESTART 重启动画引起切点但颜色仍分别合格', 'ordered', 3, ['G19/CUT-EXTRA']],
  ['GT-G18-STATIC 纯静态渐变按清单的静帧预算阻断', 'ramp', 3, ['G18/DFR-EXCEEDED', 'G18/DFR-EXCEEDED']]
] as const)
  test(name, async () => {
    const components = [0, length].map((startFrame) => ({
      path: 'layer' + startFrame,
      stage: 'pixi',
      component: { id: 'atom.dither', version: '1.0.0' },
      startFrame,
      durationFrames: length,
      slots: { mode }
    }))
    const p = await render(
      process.cwd(),
      resolve('out/gates/color-repeat-' + mode + length),
      components,
      {},
      ['--check'],
      2 * length,
      failures.length ? 10 : 12
    )
    assert.deepEqual(
      p.verdicts.filter((v: { status: string }) => v.status === 'block').map((v: { ruleId: string }) => v.ruleId),
      failures
    )
    if (mode === 'ramp') {
      // 6 帧相同共 5 次重复，2→3 跨实例的重复计入后一个窗口。
      const blocked = p.verdicts.filter((v: { ruleId: string }) => v.ruleId === 'G18/DFR-EXCEEDED')
      assert.deepEqual(
        blocked.map((v: { objectId: string; current: string; limit: string; evidence: string }) => [
          v.objectId,
          v.current,
          v.limit,
          v.evidence
        ]),
        [
          ['frames 0-2', '2 repeats', '0 repeats', 'out/validate-scan.ndjson#L1'],
          ['frames 3-5', '3 repeats', '0 repeats', 'out/validate-scan.ndjson#L4']
        ]
      )
    }
    const vs = p.verdicts.filter((v: { gateId: string }) => v.gateId === 'G20')
    assert.equal(vs.length, 1)
    assert.equal(vs[0].status, 'pass')
    assert.equal(vs[0].current, '2 regions judged')
  })
test('GT-G20-REPORT 颜色超标保留之前的检查与实例证据', async () => {
  const cwd = mkdtempSync(resolve('out/gates/report-color-'))
  const dest = join(cwd, 'components/atoms/swatch')
  cpSync('components/atoms/dither', dest, { recursive: true })
  const file = join(dest, 'manifest.json')
  const manifest = JSON.parse(readFileSync(file, 'utf8'))
  manifest.id = 'atom.swatch'
  manifest.acceptance.colorDeviation.sampleRegions = [
    {
      id: 'sample',
      frames: 'all',
      rect: { x: 0, y: 0, width: 640, height: 360 },
      expect: { kind: 'solid', token: 'raster.palette.ink' }
    }
  ]
  writeFileSync(file, JSON.stringify(manifest))
  const p = await render(
    cwd,
    join(cwd, 'render'),
    [
      {
        path: 'ramp',
        stage: 'pixi',
        component: { id: manifest.id, version: manifest.version },
        rect: { x: 0, y: 0, w: 640, h: 360 },
        slots: { mode: 'ramp' }
      }
    ],
    { colors: { 'atom.swatch@1.0.0#sample': { maxDelta: 0, maxOutlierRatio: 0 } } },
    [],
    6,
    10
  )
  assert.ok(p.verdicts.some((v: { gateId: string }) => v.gateId === 'G14'))
  assert.equal(p.verdicts.at(-1).ruleId, 'G20/COL-PROJECT')
  assert.equal(p.verdicts.at(-1).objectId, 'ramp')
})
test('GT-G21-PREANALYSIS 不可达的响度目标保留结构化拒绝且没有最终调音或帧', async () => {
  const p = await render(
    process.cwd(),
    mkdtempSync(resolve('out/gates/preanalysis-audio-')),
    [{ ...hud, durationFrames: 48 }],
    { audio: { src: 'tests/fixtures/assets/tone-440-6s.wav', lufs: -18.12345, truePeakDbtp: -1, toleranceLu: 0 } },
    ['--format', 'mp4'],
    48,
    10,
    0
  )
  const anticipated = p.verdicts.find((v: { ruleId: string }) => v.ruleId === 'G21/AUD-PREANALYSIS-UNREACHABLE')
  assert.equal(anticipated.stage, 'C')
  assert.match(anticipated.current, /^E_MEDIA_AUDIO_TARGET:/)
  assert.equal(p.outFile, undefined)
  assert.ok(!p.verdicts.some((v: { gateId: string; stage: string }) => v.gateId === 'G14' || v.stage === 'P'))
})

test('GT-G21-REPORT 预分析本可达，最终解码时未声明静音仍保留帧检查和实际门禁报告', async () => {
  const dir = mkdtempSync(resolve('out/gates/report-audio-'))
  const src = join(dir, 'tone-with-undeclared-silence.wav')
  execFileSync('ffmpeg', [
    '-v',
    'error',
    '-f',
    'lavfi',
    '-i',
    'sine=frequency=440:sample_rate=48000:duration=0.8',
    '-af',
    'apad=whole_len=96000',
    src
  ])
  const p = await render(
    process.cwd(),
    dir,
    [{ ...hud, durationFrames: 48 }],
    { audio: { src, lufs: -18, truePeakDbtp: -1, toleranceLu: 4 } },
    ['--format', 'mp4'],
    48,
    10
  )
  assert.ok(p.verdicts.some((v: { ruleId: string }) => v.ruleId === 'G21/AUD-SILENCE'))
  assert.ok(p.verdicts.some((v: { gateId: string }) => v.gateId === 'G14'))
  assert.equal(p.audio.source, 'decoded-final')
  assert.equal(p.outFile, undefined)
})
test('GT-ASM-M-STOP 随机性声明冲突后不封装不进 P 段', async () => {
  const cwd = mkdtempSync(resolve('out/gates/report-seed-'))
  const dest = join(cwd, 'components/atoms/noise')
  cpSync('components/atoms/grain-scan', dest, { recursive: true })
  const file = join(dest, 'manifest.json')
  const manifest = JSON.parse(readFileSync(file, 'utf8'))
  manifest.id = 'atom.noise'
  manifest.randomness.usesSeed = false
  writeFileSync(file, JSON.stringify(manifest))
  const p = await render(
    cwd,
    join(cwd, 'render'),
    [
      {
        path: 'noise',
        stage: 'pixi',
        component: { id: manifest.id, version: manifest.version },
        startFrame: 0,
        durationFrames: 6,
        slots: {}
      }
    ],
    {},
    ['--check', '--format', 'mp4'],
    6,
    10
  )
  assert.ok(p.verdicts.some((v: { ruleId: string }) => v.ruleId === 'G14/FRM-DETERMINISM'))
  assert.ok(!p.verdicts.some((v: { stage: string }) => v.stage === 'P'))
  assert.equal(p.outFile, undefined)
})

test('GT-ASM-B-STOP 宿主版本不符时禁止进入探针与捕获', async () => {
  const cwd = mkdtempSync(resolve('out/gates/check-host-'))
  mkdirSync(join(cwd, 'node_modules/.bin'), { recursive: true })
  symlinkSync(resolve('node_modules/.bin/hyperframes'), join(cwd, 'node_modules/.bin/hyperframes'))
  mkdirSync(join(cwd, 'node_modules/hyperframes'))
  writeFileSync(join(cwd, 'node_modules/hyperframes/package.json'), JSON.stringify({ version: '0.0.0' }))
  const p = await render(cwd, join(cwd, 'result'), [hud], {}, ['--check'], 6, 10, 0)
  assert.deepEqual([...new Set(p.verdicts.map((v: { stage: string }) => v.stage))], ['A', 'B'])
  assert.ok(p.verdicts.some((v: { gateId: string; status: string }) => v.gateId === 'G11' && v.status === 'block'))
})
