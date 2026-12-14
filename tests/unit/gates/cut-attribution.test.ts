import { validateOutput, analyzeCuts } from '@framegantry/validator'
import test from 'node:test'
import assert from 'node:assert/strict'
import { sceneCutsGate } from '@framegantry/gates/post/scene-cuts'
import { failureAttributionGate } from '@framegantry/gates/post/failure-attribution'
import { DEFAULT_THRESHOLDS } from '@framegantry/schema'

const plan = (over: any = {}) =>
  ({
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
  }) as any
const ctx = (over: any = {}) =>
  ({
    stage: 'P',
    plan: plan(),
    project: { id: 'x', thresholds: DEFAULT_THRESHOLDS, theme: { base: 'dark-grid' } },
    manifestSet: new Map(),
    root: '/tmp',
    workDir: '/tmp',
    overrides: { forced: [], waivers: [], envDrift: false },
    ...over
  }) as never
const run19 = (c: any) => sceneCutsGate.run(c) as Array<{ ruleId: string; status: string; limit?: string }>
const run23 = (c: any) => failureAttributionGate.run(c) as Array<{ ruleId: string; status: string }>
const stats = (n: number, diffAt: number[]) =>
  Array.from({ length: n }, (_, i) => ({
    frame: i,
    width: 8,
    height: 8,
    pixelSha256: 'p' + i,
    meanLuma: 20,
    diffPrev: diffAt.includes(i) ? 0.4 : 0.01
  }))
const has = (vs: any, rule: string, status: string) =>
  (vs as Array<{ ruleId: string; status: string }>).some((v) => v.ruleId === rule && v.status === status)

test('GT-G19-03 切点错位超过容差 → block（CUT-MISALIGNED）', () => {
  const vs = run19(ctx({ plan: plan({ cuts: [{ frame: 4, kind: 'hard' }] }), frameStats: stats(12, [8]) }))
  assert.ok(has(vs, 'G19/CUT-MISALIGNED', 'block'), JSON.stringify(vs))
})
test('GT-G19-05 错位在容差内 → warn（不是 block）', () => {
  const p = plan({ cuts: [{ frame: 4, kind: 'hard' }], thresholds: { ...DEFAULT_THRESHOLDS, cutToleranceFrames: 5 } })
  const vs = run19(
    ctx({
      plan: p,
      project: { id: 'x', thresholds: p.thresholds, theme: { base: 'dark-grid' } },
      frameStats: stats(12, [8])
    })
  )
  assert.ok(has(vs, 'G19/CUT-WITHIN-TOLERANCE', 'warn'), JSON.stringify(vs))
})
test('GT-G19-04 dissolve 跨度超限 → block（CUT-DISSOLVE-SPAN）', () => {
  const vs = run19(
    ctx({
      plan: plan({ durationFrames: 60, cuts: [{ frame: 2, kind: 'dissolve', endFrame: 40 }] }),
      frameStats: stats(60, [2, 3, 40])
    })
  )
  assert.ok(has(vs, 'G19/CUT-DISSOLVE-SPAN', 'block'), JSON.stringify(vs))
})
test('GT-G19-07 声明 dissolve 但整段从未观测到 → CUT-DISSOLVE-MISSING block', () => {
  const vs = run19(
    ctx({
      plan: plan({ durationFrames: 30, cuts: [{ frame: 10, kind: 'dissolve', endFrame: 20 }] }),
      frameStats: stats(30, [])
    })
  )
  assert.ok(has(vs, 'G19/CUT-DISSOLVE-MISSING', 'block'), JSON.stringify(vs))
})
test('GT-G19-07b dissolve 起点观测到但区间内没有帧差 → 仍 missing', () => {
  const vs = run19(
    ctx({
      plan: plan({ durationFrames: 30, cuts: [{ frame: 10, kind: 'dissolve', endFrame: 20 }] }),
      frameStats: stats(30, [10])
    })
  )
  assert.ok(has(vs, 'G19/CUT-DISSOLVE-MISSING', 'block'), JSON.stringify(vs))
})
test('GR-G19-02 dissolve 起点 + 连续带都观测到 → pass', () => {
  const vs = run19(
    ctx({
      plan: plan({ durationFrames: 30, cuts: [{ frame: 10, kind: 'dissolve', endFrame: 20 }] }),
      frameStats: stats(30, [10, 12, 14, 16, 20])
    })
  )
  assert.ok(!vs.some((v) => v.status === 'block'), JSON.stringify(vs))
})
test('GT-G19-06 阈值覆盖生效并写进 limit（进指纹）', () => {
  const p = plan({ cuts: [{ frame: 4, kind: 'hard' }], thresholds: { ...DEFAULT_THRESHOLDS, cutThreshold: 0.5 } })
  const high = Array.from({ length: 12 }, (_, i) => ({
    frame: i,
    width: 8,
    height: 8,
    pixelSha256: 'p' + i,
    meanLuma: 20,
    diffPrev: i === 4 ? 0.8 : 0.01
  }))
  const vs = run19(
    ctx({ plan: p, project: { id: 'x', thresholds: p.thresholds, theme: { base: 'dark-grid' } }, frameStats: high })
  )
  const pass = vs.find((v) => v.status === 'pass')
  assert.match(String(pass?.limit), /threshold 0\.5/)
})

// ── G23 ──
const comp = (over: any) => ({
  id: 'shot.a',
  version: '1.0.0',
  granularity: 'shot',
  modality: 'dom',
  startFrame: 0,
  endFrame: 12,
  parent: null,
  instancePath: 'a',
  instanceSeed: 1,
  themeTokensUsed: [],
  manifestDigest: 'm',
  moduleDigest: 'b',
  acceptance: {},
  capabilities: { requiresWebGL: false, requiresThree: false, requiresPixi: false, perFrameRender: false },
  drawContract: { perFrameRender: false, awaitReady: true, deterministic: true },
  ...over
})
const attrPlan = () => {
  const components = [
    comp({ endFrame: 12 }),
    comp({ id: 'shot.b', instancePath: 'b', startFrame: 12, endFrame: 24, instanceSeed: 2 })
  ]
  return plan({
    durationFrames: 24,
    components,
    frameAttribution: {
      kind: 'ranges',
      ranges: [
        { start: 0, end: 12, active: [{ id: 'shot.a', version: '1.0.0', depth: 1 }] },
        { start: 12, end: 24, active: [{ id: 'shot.b', version: '1.0.0', depth: 1 }] }
      ]
    }
  })
}
const report = (rules: any) => ({ status: 'fail', rules, toolVersions: {}, thresholdSource: [], gateStatus: 'block' })
const g23ctx = (p: any, rules: any) => ctx({ plan: p, report: report(rules) })

test('GT-G23-02 归因指向不存在的组件 → ATTR-OVERLAP block', () => {
  const rules = [
    {
      ruleId: 'VAL-BLK-001',
      status: 'fail',
      message: 'x',
      objectRef: { kind: 'component', id: 'shot.zzz@9.9.9', frameRange: { start: 900, end: 901 } }
    }
  ]
  const vs = run23(g23ctx(attrPlan(), rules))
  assert.ok(has(vs, 'G23/ATTR-OVERLAP', 'block'), JSON.stringify(vs))
})
test('GT-G23-03 组件存在但帧区间不属于它 → ATTR-OVERLAP block', () => {
  const rules = [
    {
      ruleId: 'VAL-BLK-001',
      status: 'fail',
      message: 'x',
      objectRef: { kind: 'component', id: 'shot.a@1.0.0', frameRange: { start: 13, end: 14 } }
    }
  ]
  const vs = run23(g23ctx(attrPlan(), rules))
  assert.ok(has(vs, 'G23/ATTR-OVERLAP', 'block'), JSON.stringify(vs))
})
test('GT-G23-04 归因表段数相同但边界全错 → ATTR-OVERLAP block', () => {
  const p = plan({
    durationFrames: 24,
    components: attrPlan().components,
    frameAttribution: {
      kind: 'ranges',
      ranges: [
        { start: 0, end: 10, active: [{ id: 'shot.a', version: '1.0.0', depth: 1 }] },
        { start: 10, end: 24, active: [{ id: 'shot.b', version: '1.0.0', depth: 1 }] }
      ]
    }
  })
  const vs = run23(g23ctx(p, []))
  assert.ok(has(vs, 'G23/ATTR-OVERLAP', 'block'), JSON.stringify(vs))
})
test('GT-G23-05 段边界对但 active 集合不符 → ATTR-OVERLAP block', () => {
  const p = plan({
    durationFrames: 24,
    components: attrPlan().components,
    frameAttribution: {
      kind: 'ranges',
      ranges: [
        { start: 0, end: 12, active: [] },
        { start: 12, end: 24, active: [{ id: 'shot.b', version: '1.0.0', depth: 1 }] }
      ]
    }
  })
  const vs = run23(g23ctx(p, []))
  assert.ok(has(vs, 'G23/ATTR-OVERLAP', 'block'), JSON.stringify(vs))
})
test('GR-G23-01 归因与重算表相符且失败对象合法 → pass', () => {
  const rules = [
    {
      ruleId: 'VAL-BLK-001',
      status: 'fail',
      message: 'x',
      objectRef: { kind: 'component', id: 'shot.a@1.0.0', frameRange: { start: 2, end: 3 } }
    }
  ]
  const vs = run23(g23ctx(attrPlan(), rules))
  assert.ok(!vs.some((v) => v.status === 'block'), JSON.stringify(vs))
  assert.ok(has(vs, 'G23/ATTR-OK', 'pass'))
})
test('GT-G23-01 无 objectRef / 画面类缺 frameRange → ATTR-MISSING block', () => {
  assert.ok(
    has(
      run23(g23ctx(attrPlan(), [{ ruleId: 'VAL-BLK-001', status: 'fail', message: 'x' }])),
      'G23/ATTR-MISSING',
      'block'
    )
  )
  assert.ok(
    has(
      run23(
        g23ctx(attrPlan(), [
          { ruleId: 'VAL-CUT-001', status: 'fail', message: 'x', objectRef: { kind: 'component', id: 'shot.a@1.0.0' } }
        ])
      ),
      'G23/ATTR-MISSING',
      'block'
    )
  )
})
test('硬切验证与交付检查共享独占匹配，合法容差优先于远处错位', () => {
  for (const [declared, observed, rule, gate] of [
    [[5], [5], null, 'CUT-OK'],
    [[5, 6], [5], 'VAL-CUT-001', 'CUT-MISSING'],
    [[5], [5, 10], 'VAL-CUT-002', 'CUT-EXTRA'],
    [[5, 10], [5, 10], null, 'CUT-OK'],
    [[5, 10], [9], 'VAL-CUT-001', 'CUT-MISSING']
  ] as const) {
    const p = plan({
      cuts: declared.map((frame) => ({ frame, kind: 'hard' })),
      thresholds: { ...DEFAULT_THRESHOLDS, cutToleranceFrames: 1 }
    })
    const frames = stats(12, [...observed])
    const rep = validateOutput({
      plan: p,
      frames,
      manifests: new Map(),
      toolVersions: { node: 'test', chrome: 'test', hyperframes: 'test' }
    })
    const errors = rep.rules.filter((r) => r.ruleId.startsWith('VAL-CUT') && r.status === 'fail')
    assert.deepEqual(
      errors.map((r) => r.ruleId),
      rule ? [rule] : []
    )
    assert.ok(
      run19(ctx({ plan: p, frameStats: frames, project: { thresholds: p.thresholds } })).some(
        (v) => v.ruleId === 'G19/' + gate
      )
    )
    if (observed[0] === 9) assert.deepEqual([...analyzeCuts(p, frames, 0.15, 1).matches], [[1, 9]])
  }
})
test('实例路径须覆盖完整失败帧区间，同组件的不同实例不能替代', () => {
  const p = attrPlan()
  p.components[1].id = 'shot.a'
  p.frameAttribution.ranges[1].active[0].id = 'shot.a'
  for (const [id, start, end, ok] of [
    ['a', 0, 1, true],
    ['a', 11, 13, false],
    ['a', 12, 13, false],
    ['b', 12, 13, true]
  ] as const) {
    const vs = run23(
      g23ctx(p, [
        { ruleId: 'VAL-COL-001', status: 'fail', objectRef: { kind: 'component', id, frameRange: { start, end } } }
      ])
    )
    assert.equal(has(vs, 'G23/ATTR-OK', 'pass'), ok)
  }
})
