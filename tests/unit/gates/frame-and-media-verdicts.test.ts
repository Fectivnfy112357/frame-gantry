import { fileURLToPath } from 'node:url'
import test from 'node:test'
import assert from 'node:assert/strict'
import { frameContinuityGate } from '@framegantry/gates/post/frame-continuity'
import { regionColorsGate } from '@framegantry/gates/post/region-colors'
import { projectSchemaGate } from '../../../packages/engine/gates/src/pre/project-schema.ts'
import { audioQualityGate } from '@framegantry/gates/post/audio-quality'
import { DEFAULT_THRESHOLDS, manifestKey } from '@framegantry/schema'

const colorThemeRoot = fileURLToPath(new URL('../../fixtures/gates/region-colors/theme-root/', import.meta.url))

const repoRoot = fileURLToPath(new URL('../../../', import.meta.url))

const plan = (over: any = {}) =>
  ({
    planVersion: '0.2.0',
    sdkVersion: '0.1.0',
    fps: 24,
    compositionId: 'x',
    compositionWidth: 8,
    compositionHeight: 8,
    outputWidth: 8,
    outputHeight: 8,
    reproStrategy: 'self-compare',
    durationFrames: 24,
    seed: 7,
    components: [],
    cuts: [],
    expectedBlack: [],
    frameAttribution: { kind: 'ranges', ranges: [] },
    thresholds: DEFAULT_THRESHOLDS,
    assets: [],
    envRequirement: { requiresWebGL: false, requiresThree: false, requiresPixi: false, browserPathVar: 'none' },
    renderMode: 'standard',
    gates: [],
    encodeSpec: {},
    envDrift: false,
    roundingLog: [],
    ...over
  }) as any
const project = (over: any = {}) => ({
  id: 'x',
  thresholds: DEFAULT_THRESHOLDS,
  theme: { base: 'g20-fixture' },
  ...over
})
const ctx = (over: any = {}) =>
  ({
    stage: 'P',
    plan: plan(),
    project: project(),
    manifestSet: new Map(),
    root: repoRoot,
    packagedComponentRoot: colorThemeRoot,
    workDir: '/tmp',
    overrides: { forced: [], waivers: [], envDrift: false },
    ...over
  }) as never
const run18 = (o: any) => frameContinuityGate.run(ctx(o)) as Array<{ ruleId: string; status: string }>
const run20 = (o: any) => regionColorsGate.run(ctx(o)) as Array<{ ruleId: string; status: string }>
const run21 = (o: any) => audioQualityGate.run(ctx(o)) as Array<{ ruleId: string; status: string }>
const has = (vs: Array<{ ruleId: string; status: string }>, rule: string, status: string) =>
  vs.some((v) => v.ruleId === rule && v.status === status)
const comp = (over: any = {}) => ({
  id: 'shot.x',
  version: '1.0.0',
  granularity: 'shot',
  modality: 'dom',
  startFrame: 0,
  endFrame: 24,
  parent: null,
  instancePath: 'main',
  instanceSeed: 1,
  themeTokensUsed: [],
  manifestDigest: 'm',
  moduleDigest: 'b',
  acceptance: {},
  capabilities: { requiresWebGL: false, requiresThree: false, requiresPixi: false, perFrameRender: false },
  drawContract: { perFrameRender: false, awaitReady: true, deterministic: true },
  ...over
})

test('缺少响度目标也不能掩盖终片采样率错误', () => {
  const verdicts = run21({ project: project(audible), media: media(audio({ sampleRate: 44100 })) })
  assert.ok(has(verdicts, 'G21/AUD-FORMAT', 'block'))
  assert.ok(has(verdicts, 'G21/AUD-THRESHOLD-MISSING', 'needs-threshold'))
})
const stillStats = (n: number, same: boolean) =>
  Array.from({ length: n }, (_, i) => ({
    frame: i,
    width: 8,
    height: 8,
    pixelSha256: same ? 'same' : 'p' + i,
    meanLuma: 24,
    diffPrev: 0
  }))
const manifest = (acceptance: any) => ({
  manifestVersion: '1.2.0',
  id: 'shot.x',
  version: '1.0.0',
  granularity: 'shot',
  modality: 'dom',
  inputs: [],
  children: null,
  themeTokens: { consumes: [] },
  assets: [],
  license: { source: 'self', license: 'MIT', redistributable: true },
  timing: {},
  randomness: { usesSeed: false },
  acceptance,
  capabilities: { requiresWebGL: false, requiresThree: false, requiresPixi: false, perFrameRender: false },
  drawContract: { perFrameRender: false, awaitReady: true, deterministic: true },
  failureHints: {}
})

test('GT-G18-02 死帧重复数超过声明上限 → block', () => {
  const vs = run18({
    plan: plan({ components: [comp({ acceptance: { maxStillFrames: 1 } })] }),
    frameStats: stillStats(12, true)
  })
  assert.ok(has(vs, 'G18/DFR-EXCEEDED', 'block'), JSON.stringify(vs))
})
test('GT-G18-05 区间没有活跃组件时用项目默认上限 → 仍 block', () => {
  const p = plan({ frameAttribution: { kind: 'ranges', ranges: [{ start: 0, end: 12, active: [] }] } })
  const vs = run18({ plan: p, frameStats: stillStats(12, true) })
  assert.ok(has(vs, 'G18/DFR-EXCEEDED', 'block'), JSON.stringify(vs))
})
test('GR-G18-01 声明了足够大的 maxStillFrames → 不误伤（含 80% 预警）', () => {
  const p = plan({
    components: [comp({ acceptance: { maxStillFrames: 20 } })],
    frameAttribution: {
      kind: 'ranges',
      ranges: [{ start: 0, end: 12, active: [{ id: 'shot.x', version: '1.0.0', depth: 1 }] }]
    }
  })
  const vs = run18({ plan: p, frameStats: stillStats(12, true) })
  assert.ok(!vs.some((v) => v.status === 'block'), JSON.stringify(vs))
})

test('GT-G20-01 solid 区最差帧越界 → block（用单遍 regionStats，不二次解码）', () => {
  const m = manifest({
    colorDeviation: {
      sampleRegions: [
        {
          id: 'r',
          frames: 'all',
          rect: { x: 0, y: 0, width: 4, height: 4 },
          expect: { kind: 'solid', token: 'color.surface' }
        }
      ]
    }
  })
  const vs = run20({
    plan: plan({ components: [comp()] }),
    manifestSet: new Map([[manifestKey('shot.x', '1.0.0'), m]]),
    regionStats: [
      {
        key: JSON.stringify(['main', 'r']),
        worstFrame: 7,
        worstRatio: 0.61,
        worstMeanDelta: 41,
        framesJudged: 24,
        minMeanLuma: 10
      }
    ],
    frameStats: stillStats(24, false)
  })
  const hit = vs.find((v) => v.ruleId === 'G20/COL-SOLID')
  assert.equal(hit?.status, 'block')
})
test('GT-G20-08 只有一帧越界也必须 block（取最差帧而非平均）', () => {
  const m = manifest({
    colorDeviation: {
      sampleRegions: [
        {
          id: 'r',
          frames: [7],
          rect: { x: 0, y: 0, width: 4, height: 4 },
          expect: { kind: 'solid', token: 'color.surface' }
        }
      ]
    }
  })
  const vs = run20({
    plan: plan({ components: [comp()] }),
    manifestSet: new Map([[manifestKey('shot.x', '1.0.0'), m]]),
    regionStats: [
      {
        key: JSON.stringify(['main', 'r']),
        worstFrame: 7,
        worstRatio: 0.2,
        worstMeanDelta: 12,
        framesJudged: 1,
        minMeanLuma: 10
      }
    ],
    frameStats: stillStats(24, false)
  })
  assert.ok(has(vs, 'G20/COL-SOLID', 'block'), JSON.stringify(vs))
})

const audio = (over: any = {}) => ({
  source: 'decoded-final',
  integratedLufs: -16.1,
  truePeakDbtp: -1.4,
  silenceRatio: 0,
  silentRuns: [],
  sampleRate: 48000,
  channels: 1,
  durationSec: 1,
  ...over
})
const media = (a: any) => ({
  path: 'out.mp4',
  probe: { format: { durationSec: 1, formatName: 'mp4' }, streams: [] },
  audio: a
})
const audible = { audio: [{ id: 'a', src: 'a.wav', startSeconds: 0, durationSeconds: 1 }] }
const target = { ...DEFAULT_THRESHOLDS, lufs: -16, truePeakDbtp: -1 }

test('GT-G21-02 真峰值超限 → block', () => {
  const vs = run21({
    plan: plan({ thresholds: target }),
    project: project({ thresholds: target, ...audible }),
    media: media(audio({ truePeakDbtp: -0.2 }))
  })
  assert.ok(has(vs, 'G21/AUD-TP', 'block'), JSON.stringify(vs))
})
test('GT-G21-03 有声区出现 ≥0.5s 静音 → block', () => {
  const vs = run21({
    plan: plan({ thresholds: target }),
    project: project({ thresholds: target, ...audible }),
    media: media(audio({ silentRuns: [{ startSec: 0.2, endSec: 0.9 }] }))
  })
  assert.ok(has(vs, 'G21/AUD-SILENCE', 'block'), JSON.stringify(vs))
})
test('GR-G21-02 声明过的静音段不误伤 → 不 block', () => {
  const proj = {
    audio: [
      {
        id: 'a',
        src: 'a.wav',
        startSeconds: 0,
        durationSeconds: 1,
        silentSegments: [{ startSeconds: 0.2, endSeconds: 0.9 }]
      }
    ]
  }
  const vs = run21({
    plan: plan({ thresholds: target }),
    project: project({ thresholds: target, ...proj }),
    media: media(audio({ silentRuns: [{ startSec: 0.2, endSec: 0.9 }] }))
  })
  assert.ok(!has(vs, 'G21/AUD-SILENCE', 'block'), JSON.stringify(vs))
})
test('GT-G21-05 采样率不符 → block', () => {
  const vs = run21({
    plan: plan({ thresholds: target }),
    project: project({ thresholds: target, ...audible }),
    media: media(audio({ sampleRate: 44100 }))
  })
  assert.ok(has(vs, 'G21/AUD-FORMAT', 'block'), JSON.stringify(vs))
})
test('GT-G21-06 几乎全静音 → block（卡上只允许 block/needs-threshold，不再是 warn）', () => {
  const vs = run21({
    plan: plan({ thresholds: target }),
    project: project({ thresholds: target, ...audible }),
    media: media(audio({ silenceRatio: 0.995 }))
  })
  assert.ok(has(vs, 'G21/AUD-SILENCE-INPUT', 'block'), JSON.stringify(vs))
})
test('GT-G21-07 声明侧声道不符 → block', () => {
  const proj = { audio: [{ id: 'a', src: 'a.wav', startSeconds: 0, durationSeconds: 1, channels: 2 }] }
  const vs = run21({
    plan: plan({ thresholds: target }),
    project: project({ thresholds: target, ...proj }),
    media: media(audio({ channels: 1 }))
  })
  assert.ok(has(vs, 'G21/AUD-FORMAT', 'block'), JSON.stringify(vs))
})
test('重复帧跨实例边界按当前实例预算计数，证据从第一行开始', () => {
  for (const [left, right, line] of [
    [9, 0, 4],
    [0, 9, 1],
    [9, 9, null],
    [9, 2, 4]
  ] as const) {
    const components = [
      comp({ endFrame: 3, acceptance: { maxStillFrames: left } }),
      comp({ instancePath: 'other', startFrame: 3, endFrame: 6, acceptance: { maxStillFrames: right } })
    ]
    const vs = frameContinuityGate.run(ctx({ plan: plan({ components }), frameStats: stillStats(6, true) })) as Array<{
      ruleId: string
      evidence?: string
    }>
    assert.equal(
      vs.find((v) => v.ruleId === 'G18/DFR-EXCEEDED')?.evidence,
      line ? 'out/validate-scan.ndjson#L' + line : undefined
    )
  }
})
test('所有音轨声明在输入阶段对照编码目标，终片只核对解码实测采样率', async () => {
  for (const declared of [44100, 48000, undefined])
    for (const sampleRate of [44100, 48000]) {
      const track = audible.audio[0]!
      const input = project({
        width: 640,
        height: 480,
        seed: 7,
        durationFrames: 24,
        fps: 24,
        timeline: [],
        thresholds: target,
        audio: [track, { ...track, id: 'b', sampleRate: declared }]
      })
      const pre = await projectSchemaGate.run(ctx({ stage: 'A', project: input }))
      assert.deepEqual(
        pre.filter((v) => v.status === 'block').map((v) => v.field),
        declared === 44100 ? ['/audio/1/sampleRate'] : []
      )
      // 单独构造终片测量，证明前置声明不会替代媒体复测。
      const post = run21({ project: input, media: media(audio({ sampleRate })) })
      assert.deepEqual(
        post.map((v) => [v.ruleId, v.status]),
        sampleRate === 44100 ? [['G21/AUD-FORMAT', 'block']] : [['G21/AUD-OK', 'pass']]
      )
    }
})
