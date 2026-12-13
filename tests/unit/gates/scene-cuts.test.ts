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

const shot = (startFrame: number, endFrame: number) => ({ granularity: 'shot', startFrame, endFrame })
function judge(diffs: number[], hard: number[], components = [shot(0, diffs.length)], rms = diffs, tolerance = 0) {
  const thresholds = { ...DEFAULT_THRESHOLDS, cutToleranceFrames: tolerance }
  const frameStats = diffs.map((diffPrev, frame) => ({
    frame,
    diffPrev,
    diffRms: rms[frame],
    meanLuma: [100, 119, 130, 133][frame] ?? 133
  }))
  const cuts = hard.map((frame) => ({ frame, kind: 'hard' }))
  return (
    sceneCutsGate.run(
      ctx({ plan: plan({ cuts, components, thresholds }), project: { thresholds }, frameStats })
    ) as Array<{ ruleId: string }>
  ).map((v) => v.ruleId)
}

test('短闪两次跳变各自匹配，单峰不能借给相邻声明，容差不掩盖额外跳变', () => {
  const flash = [0, 0.55, 0, 0.8, 0]
  assert.deepEqual(judge(flash, [1, 3]), ['G19/CUT-OK'])
  assert.deepEqual(judge([0, 0, 0, 0.8, 0], [1, 3], undefined, undefined, 2), ['G19/CUT-MISSING'])
  assert.deepEqual(judge(flash, [3], undefined, undefined, 2), ['G19/CUT-EXTRA'])
})
test('局部变化需同时具备换镜、强均方根和局部峰值', () => {
  const shots = [shot(0, 2), shot(2, 5)]
  const small = [0, 0.01, 0.09, 0.01, 0]
  const rms = [0, 0.01, 0.23, 0.01, 0]
  assert.deepEqual(judge(small, [2], shots, rms), ['G19/CUT-OK'])
  assert.deepEqual(judge(small, [2], shots), ['G19/CUT-MISSING'])
  assert.deepEqual(judge(small, [2], undefined, rms), ['G19/CUT-MISSING'])
  assert.deepEqual(judge([0, 0.12, 0.09, 0.01, 0], [2], shots, rms), ['G19/CUT-MISSING'])
})
test('镜内连续减速不报额外切点，孤立跳变、实例重启和缺少尾帧仍报错', () => {
  const motion = [0, 0.21, 0.14, 0.06, 0]
  assert.deepEqual(judge(motion, []), ['G19/CUT-OK'])
  assert.deepEqual(judge(motion, [], [shot(0, 1), shot(1, 5)]), ['G19/CUT-EXTRA'])
  assert.deepEqual(judge([0, 0.21, 0, 0, 0], []), ['G19/CUT-EXTRA'])
  assert.deepEqual(judge(motion.slice(0, 3), []), ['G19/CUT-EXTRA'])
})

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
