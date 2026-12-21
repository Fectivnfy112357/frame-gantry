import { fileURLToPath } from 'node:url'
import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { recomputeAttribution } from '@framegantry/gates/pre/component-integrity'
import { rescanHostHtml } from '@framegantry/gates/pre/host-structure'
import { tokenToRgb } from '@framegantry/validator'
import { frameContinuityGate } from '@framegantry/gates/post/frame-continuity'
import { sceneCutsGate } from '@framegantry/gates/post/scene-cuts'
import { regionColorsGate } from '@framegantry/gates/post/region-colors'
import { colorDecision } from '@framegantry/gates'
import { DEFAULT_THRESHOLDS } from '@framegantry/schema'
import type { RenderPlan } from '@framegantry/schema'
import type { GateContext } from '@framegantry/gates'

const colorThemeRoot = fileURLToPath(new URL('../../fixtures/gates/region-colors/theme-root/', import.meta.url))

const plan = (over: Partial<RenderPlan> = {}): RenderPlan => ({
  planVersion: '0.2.0',
  sdkVersion: '0.1.0',
  fps: 24,
  compositionId: 'x',
  compositionWidth: 320,
  compositionHeight: 240,
  outputWidth: 320,
  outputHeight: 240,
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
  encodeSpec: {} as RenderPlan['encodeSpec'],
  envDrift: false,
  roundingLog: [],
  ...over
})

const ctx = (over: Record<string, unknown> = {}): GateContext =>
  ({
    stage: 'A',
    plan: plan(),
    project: {
      id: 'x',
      fps: 24,
      width: 320,
      height: 240,
      durationFrames: 24,
      seed: 7,
      renderMode: 'standard',
      theme: { base: 'g20-fixture' },
      timeline: [],
      thresholds: DEFAULT_THRESHOLDS
    },
    manifestSet: new Map(),
    root: process.cwd(),
    packagedComponentRoot: colorThemeRoot,
    workDir: tmpdir(),
    overrides: { forced: [], waivers: [], envDrift: false },
    ...over
  }) as unknown as GateContext

test('GT-G04-08 归因区间数超过 2N+1 时形状异常', () => {
  const p = plan({ components: [] })
  const attr = recomputeAttribution(p)
  assert.equal(attr.ranges.length, 1)
  assert.deepEqual(attr.ranges[0], { start: 0, end: 24, active: [] })
})

test('GR-G04-01 合法两层嵌套的归因覆盖 [0,duration) 且无空档', () => {
  const p = plan({
    durationFrames: 24,
    components: [
      {
        id: 'segment.a',
        version: '1.0.0',
        granularity: 'segment',
        modality: 'dom',
        startFrame: 0,
        endFrame: 24,
        parent: null,
        instancePath: 'a',
        instanceSeed: 1,
        themeTokensUsed: [],
        manifestDigest: 'm',
        moduleDigest: 'b',
        acceptance: {},
        capabilities: { requiresWebGL: false, requiresThree: false, requiresPixi: false, perFrameRender: false },
        drawContract: { perFrameRender: false, awaitReady: true, deterministic: true }
      },
      {
        id: 'shot.b',
        version: '1.0.0',
        granularity: 'shot',
        modality: 'dom',
        startFrame: 6,
        endFrame: 18,
        parent: 'a',
        instancePath: 'a/children[0]',
        instanceSeed: 2,
        themeTokensUsed: [],
        manifestDigest: 'm',
        moduleDigest: 'b',
        acceptance: {},
        capabilities: { requiresWebGL: false, requiresThree: false, requiresPixi: false, perFrameRender: false },
        drawContract: { perFrameRender: false, awaitReady: true, deterministic: true }
      }
    ]
  })
  const attr = recomputeAttribution(p)
  assert.equal(attr.ranges[0]?.start, 0)
  assert.equal(attr.ranges[attr.ranges.length - 1]?.end, 24)
  for (let i = 1; i < attr.ranges.length; i++) assert.equal(attr.ranges[i - 1]?.end, attr.ranges[i]?.start)
  const mid = attr.ranges.find((r) => r.start === 6 && r.end === 18)
  assert.equal(mid?.active.length, 2, '嵌套区间必须同时活跃父子')
  const deepest = [...(mid?.active ?? [])].sort((a, b) => b.depth - a.depth)[0]
  assert.equal(deepest?.id, 'shot.b', '归因取最内层')
})

test('GT-G06-01..05 独立复扫宿主结构', () => {
  const dir = mkdtempSync(join(tmpdir(), 'hostStructureGate-'))
  writeFileSync(
    join(dir, 'index.html'),
    '<html><body><main data-width="320"><div></div></main><script>window.__timelines = [];</script></body></html>'
  )
  const r = rescanHostHtml(dir)
  assert.equal(r.rootCount, 0, 'GT-G06-01 缺组合根')
  assert.equal(r.timelineRegistryShape, 'array', 'GT-G06-03 数组形式必须被识别')
  assert.equal(r.dataWidth, 320)
  assert.equal(r.hasIndexHtml, true)

  writeFileSync(
    join(dir, 'index.html'),
    '<html><body><main data-composition-id="x" data-width="320" data-height="240" data-fps="24" data-duration="1" data-no-timeline><audio src="a.wav"></audio></main></body></html>'
  )
  const r2 = rescanHostHtml(dir)
  assert.equal(r2.mediaMissingId, 1, 'GT-G06-05 媒体缺 id')
  assert.equal(r2.hasNoTimelineFlag, true, 'GT-G06-04 的反向：有标记时必须看见')
})

test('GR-G06-01 六条标记齐全的宿主页', () => {
  const dir = mkdtempSync(join(tmpdir(), 'g06ok-'))
  writeFileSync(
    join(dir, 'index.html'),
    '<main data-composition-id="x" data-width="320" data-height="240" data-fps="24" data-duration="1"></main><script>window.__timelines = {"x": 1};</script><audio id="media_1_voice" src="a.wav"></audio>'
  )
  const r = rescanHostHtml(dir)
  assert.equal(r.rootCount, 1)
  assert.equal(r.timelineRegistryShape, 'object')
  assert.deepEqual(r.mediaIds, ['media_1_voice'])
  assert.equal(r.mediaMissingId, 0)
})

test('GT-G18-01 未声明黑场超过允许帧数必须 block', () => {
  const stats = Array.from({ length: 12 }, (_, i) => ({
    frame: i,
    width: 320,
    height: 240,
    pixelSha256: 'a',
    meanLuma: i < 6 ? 24 : 0,
    diffPrev: 0
  }))
  const vs = frameContinuityGate.run(ctx({ frameStats: stats })) as ReturnType<typeof frameContinuityGate.run>
  const blocked = (vs as Array<{ ruleId: string; status: string }>).filter((v) => v.status === 'block')
  assert.ok(blocked.some((v) => v.ruleId === 'G18/BLK-UNDECLARED'))
})

test('GT-G18-03 已声明黑场（带 reason）不误伤', () => {
  const stats = Array.from({ length: 12 }, (_, i) => ({
    frame: i,
    width: 320,
    height: 240,
    pixelSha256: 'a' + i,
    meanLuma: i < 6 ? 24 : 0,
    diffPrev: 0
  }))
  const p = plan({
    durationFrames: 12,
    expectedBlack: [{ startFrame: 6, endFrame: 11, reason: 'declared fade to black' }]
  })
  const vs = frameContinuityGate.run(ctx({ plan: p, frameStats: stats })) as Array<{ ruleId: string; status: string }>
  assert.ok(!vs.some((v) => v.ruleId === 'G18/BLK-UNDECLARED'))
})

test('GT-G18-04 expectedBlack 缺 reason 不豁免', () => {
  const stats = Array.from({ length: 12 }, (_, i) => ({
    frame: i,
    width: 320,
    height: 240,
    pixelSha256: 'a' + i,
    meanLuma: i < 6 ? 24 : 0,
    diffPrev: 0
  }))
  const p = plan({ durationFrames: 12, expectedBlack: [{ startFrame: 6, endFrame: 11, reason: '   ' }] })
  const vs = frameContinuityGate.run(ctx({ plan: p, frameStats: stats })) as Array<{ ruleId: string; status: string }>
  assert.ok(vs.some((v) => v.ruleId === 'G18/BLK-UNDECLARED'))
})

test('GT-G19-01 GT-G19-02 缺失与多余切点各自阻断（错位归 CUT-MISALIGNED）', () => {
  const flat = Array.from({ length: 12 }, (_, i) => ({
    frame: i,
    width: 320,
    height: 240,
    pixelSha256: 'x',
    meanLuma: 20,
    diffPrev: 0.01
  }))
  const withCut = flat.map((f) => (f.frame === 6 ? { ...f, diffPrev: 0.4 } : f))
  // 没有任何切点被观测到 → MISSING
  const missing = sceneCutsGate.run(
    ctx({ plan: plan({ durationFrames: 12, cuts: [{ frame: 3, kind: 'hard' }] }), frameStats: flat })
  ) as Array<{ ruleId: string; status: string }>
  assert.ok(
    missing.some((v) => v.ruleId === 'G19/CUT-MISSING' && v.status === 'block'),
    JSON.stringify(missing)
  )
  // 观测到但没声明 → EXTRA
  const extra = sceneCutsGate.run(ctx({ plan: plan({ durationFrames: 12, cuts: [] }), frameStats: withCut })) as Array<{
    ruleId: string
    status: string
  }>
  assert.ok(
    extra.some((v) => v.ruleId === 'G19/CUT-EXTRA' && v.status === 'block'),
    JSON.stringify(extra)
  )
  // 声明与观测一致 → pass
  const ok = sceneCutsGate.run(
    ctx({ plan: plan({ durationFrames: 12, cuts: [{ frame: 6, kind: 'hard' }] }), frameStats: withCut })
  ) as Array<{ status: string }>
  assert.ok(
    ok.every((v) => v.status === 'pass'),
    JSON.stringify(ok)
  )
})

test('GN-G20-02 GN-G20-06 未实现的 expect.kind 必须是 needs-threshold，不得 pass', () => {
  for (const kind of ['ramp', 'palette'] as const) {
    const d = colorDecision(kind)
    assert.equal(d.status, 'needs-threshold', kind + ' 没有正式阈值')
  }
  assert.equal(colorDecision('solid').status, 'ok')
  assert.equal(colorDecision('solid').value, 6)
})

test('GT-G20-05 采样区缺 expect 阻断；GR-G20-02 全 notJudged 不再通过、notJudged + 可判区才通过', () => {
  const comp = (expect: unknown) => ({
    id: 'shot.x',
    version: '1.0.0',
    granularity: 'shot',
    modality: 'dom',
    startFrame: 0,
    endFrame: 24,
    parent: null,
    instancePath: 'a',
    instanceSeed: 1,
    themeTokensUsed: [],
    manifestDigest: 'm',
    moduleDigest: 'b',
    acceptance: {
      colorDeviation: { sampleRegions: [{ id: 'r', frames: 'all', rect: { x: 0, y: 0, width: 8, height: 8 }, expect }] }
    },
    capabilities: { requiresWebGL: false, requiresThree: false, requiresPixi: false, perFrameRender: false },
    drawContract: { perFrameRender: false, awaitReady: true, deterministic: true }
  })
  const set = new Map([
    [
      'shot.x@1.0.0',
      {
        id: 'shot.x',
        acceptance: {
          colorDeviation: { sampleRegions: [{ id: 'r', rect: { x: 0, y: 0, width: 8, height: 8 }, expect: undefined }] }
        }
      }
    ]
  ])
  const missing = regionColorsGate.run(
    ctx({ plan: plan({ components: [comp(undefined)] as never }), manifestSet: set as never, frameStats: [] })
  ) as Array<{ ruleId: string; status: string }>
  assert.ok(missing.some((v) => v.ruleId === 'G20/COL-NOTJUDGED-MISSING' && v.status === 'block'))

  const okSet = new Map([
    [
      'shot.x@1.0.0',
      {
        id: 'shot.x',
        acceptance: {
          colorDeviation: {
            sampleRegions: [
              {
                id: 'r',
                rect: { x: 0, y: 0, width: 8, height: 8 },
                expect: { kind: 'notJudged', reason: 'grain overlay' }
              }
            ]
          }
        }
      }
    ]
  ])
  //所有区域都 notJudged 时 checked=0——判据没有输入，不得以「判了 0 个区」通过。
  const ok = regionColorsGate.run(
    ctx({
      plan: plan({ components: [comp({ kind: 'notJudged', reason: 'grain overlay' })] as never }),
      manifestSet: okSet as never,
      frameStats: []
    })
  ) as Array<{ ruleId: string; status: string }>
  assert.ok(
    ok.some((v) => v.ruleId === 'G20/COL-NO-JUDGEABLE' && v.status === 'block'),
    JSON.stringify(ok)
  )
  assert.ok(!ok.some((v) => v.ruleId === 'G20/COL-OK'))

  // 一个可判区 + 一个不判区：通过，理由进留痕
  const mixedSet = new Map([
    [
      'shot.x@1.0.0',
      {
        id: 'shot.x',
        acceptance: {
          colorDeviation: {
            sampleRegions: [
              {
                id: 'r',
                rect: { x: 0, y: 0, width: 8, height: 8 },
                expect: { kind: 'notJudged', reason: 'grain overlay' }
              },
              {
                id: 'e',
                rect: { x: 0, y: 0, width: 8, height: 8 },
                expect: { kind: 'effect' }
              }
            ]
          }
        }
      }
    ]
  ])
  const mixed = regionColorsGate.run(
    ctx({
      plan: plan({ components: [comp({ kind: 'notJudged', reason: 'grain overlay' })] as never }),
      manifestSet: mixedSet as never,
      frameStats: [],
      regionStats: [
        {
          key: JSON.stringify(['a', 'e']),
          worstFrame: 0,
          worstRatio: 0,
          worstMeanDelta: 0,
          framesJudged: 24,
          minMeanLuma: 0,
          framesWithContent: 1,
          maxPixelLuma: 20
        }
      ]
    })
  ) as Array<{ ruleId: string; status: string }>
  assert.ok(
    mixed.some((v) => v.ruleId === 'G20/COL-OK' && v.status === 'pass'),
    JSON.stringify(mixed)
  )
})

test('tokenToRgb 支持 #rgb / #rrggbb / rgb()', () => {
  assert.deepEqual(tokenToRgb({ a: '#fff' }, 'a'), { r: 255, g: 255, b: 255 })
  assert.deepEqual(tokenToRgb({ a: '#0f172a' }, 'a'), { r: 15, g: 23, b: 42 })
  assert.deepEqual(tokenToRgb({ a: 'rgb(1, 2, 3)' }, 'a'), { r: 1, g: 2, b: 3 })
  assert.equal(tokenToRgb({ a: 'var(--x)' }, 'a'), null)
})
test('GR-G18-02 两帧黑场已声明', () => {
  const stats = Array.from({ length: 12 }, (_, i) => ({
    frame: i,
    width: 320,
    height: 240,
    pixelSha256: 'a' + i,
    meanLuma: i < 10 ? 24 : 0,
    diffPrev: 0
  }))
  const p = plan({
    durationFrames: 12,
    expectedBlack: [{ startFrame: 10, endFrame: 11, reason: 'declared fade to black' }]
  })
  const vs = frameContinuityGate.run(ctx({ plan: p, frameStats: stats })) as Array<{ ruleId: string; status: string }>
  assert.ok(!vs.some((v) => v.ruleId === 'G18/BLK-UNDECLARED'))
})
