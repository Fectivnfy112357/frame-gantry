import test from 'node:test'
import assert from 'node:assert/strict'
import { sceneCutsGate } from '@framegantry/gates/post/scene-cuts'
import { DEFAULT_THRESHOLDS } from '@framegantry/schema'

const plan = (over: Record<string, unknown>) => ({
  planVersion: '0.2.0',
  sdkVersion: '0.1.0',
  fps: 24,
  compositionId: 'x',
  compositionWidth: 320,
  compositionHeight: 240,
  outputWidth: 320,
  outputHeight: 240,
  reproStrategy: 'self-compare',
  durationFrames: 12,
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
})

const ctx = (over: Record<string, unknown>) =>
  ({
    stage: 'P',
    plan: plan({}),
    project: { id: 'x', thresholds: DEFAULT_THRESHOLDS, theme: { base: 'dark-grid' } },
    manifestSet: new Map(),
    root: '/tmp',
    workDir: '/tmp',
    overrides: { forced: [], waivers: [], envDrift: false },
    ...over
  }) as never

const statsAt = (cutFrame: number, n = 12) =>
  Array.from({ length: n }, (_, i) => ({
    frame: i,
    width: 8,
    height: 8,
    pixelSha256: 'p' + i,
    meanLuma: 20,
    diffPrev: i === cutFrame ? 0.4 : 0.01
  }))

test('GT-G19-03 切点错位超过容差 → block（CUT-MISALIGNED）', () => {
  const vs = sceneCutsGate.run(
    ctx({ plan: plan({ durationFrames: 12, cuts: [{ frame: 4, kind: 'hard' }] }), frameStats: statsAt(8) })
  ) as Array<{ ruleId: string; status: string }>
  assert.ok(
    vs.some((v) => v.ruleId === 'G19/CUT-MISALIGNED' && v.status === 'block'),
    JSON.stringify(vs)
  )
})

test('GT-G19-05 错位在容差内 → warn（不是 block）', () => {
  const p = plan({
    durationFrames: 12,
    cuts: [{ frame: 4, kind: 'hard' }],
    thresholds: { ...DEFAULT_THRESHOLDS, cutToleranceFrames: 5 }
  })
  const vs = sceneCutsGate.run(
    ctx({
      plan: p,
      project: { id: 'x', thresholds: p.thresholds, theme: { base: 'dark-grid' } },
      frameStats: statsAt(8)
    })
  ) as Array<{ ruleId: string; status: string }>
  assert.ok(
    vs.some((v) => v.ruleId === 'G19/CUT-WITHIN-TOLERANCE' && v.status === 'warn'),
    JSON.stringify(vs)
  )
})

test('GT-G19-04 dissolve 两点 + 跨度超限 → block（CUT-DISSOLVE-SPAN）', () => {
  const cuts = [{ frame: 2, kind: 'dissolve', endFrame: 40 }]
  const vs = sceneCutsGate.run(ctx({ plan: plan({ durationFrames: 60, cuts }), frameStats: statsAt(2, 60) })) as Array<{
    ruleId: string
    status: string
  }>
  assert.ok(
    vs.some((v) => v.ruleId === 'G19/CUT-DISSOLVE-SPAN' && v.status === 'block'),
    JSON.stringify(vs)
  )
})
