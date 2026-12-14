import { deliveryFixture } from '../../helpers/publication.ts'
import test from 'node:test'
import assert from 'node:assert/strict'
import { deliveryEvidenceGate } from '@framegantry/gates/publish/delivery-evidence'
import { DEFAULT_THRESHOLDS } from '@framegantry/schema'

const plan = (over: Record<string, unknown> = {}) => ({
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
  gates: ['G1', 'G2', 'G25'],
  encodeSpec: {},
  envDrift: false,
  roundingLog: [],
  ...over
})

const ctx = (over: Record<string, unknown> = {}) =>
  ({
    plan: plan(),
    project: { id: 'x' },
    manifestSet: new Map(),
    root: '/tmp',
    workDir: '/tmp',
    overrides: { forced: [], waivers: [], envDrift: false },
    priorVerdicts: [],
    stage: 'PUB',
    ...over
  }) as never

const run = (c: unknown) => deliveryEvidenceGate.run(c as never) as Array<{ ruleId: string; status: string }>
const has = (vs: Array<{ ruleId: string; status: string }>, rule: string) => vs.some((v) => v.ruleId === rule)

test('GT-G31-01 plan.gates 里有门从没跑且没记为 skippedByBlock → DELIVER-GATE-SKIP', () => {
  const vs = run(
    ctx({
      priorVerdicts: [
        { stage: 'A', gateId: 'G1', ruleId: 'G1/SCHEMA-OK', status: 'pass' },
        { stage: 'A', gateId: 'G2', ruleId: 'G2/SLOT-OK', status: 'pass' }
      ]
    })
  )
  assert.ok(has(vs, 'G31/DELIVER-GATE-SKIP'))
})

test('GR-G31-01 因前段阻断跳过的门不误报跳门（skippedByBlock）', () => {
  const vs = run(
    ctx({
      priorVerdicts: [
        { stage: 'A', gateId: 'G1', ruleId: 'G1/SCHEMA-OK', status: 'pass' },
        { stage: 'A', gateId: 'G2', ruleId: 'G2/SLOT-INVALID', status: 'block' }
      ],
      skippedByBlock: ['G25']
    })
  )
  assert.ok(has(vs, 'G31/DELIVER-PRIOR-BLOCK'))
  assert.ok(!has(vs, 'G31/DELIVER-GATE-SKIP'))
  assert.ok(has(vs, 'G31/DELIVER-GATES-SKIPPED-BY-BLOCK'))
})

test('GT-G31-02 force 缺 reason → DELIVER-FORCE-NO-REASON', () => {
  const vs = run(
    ctx({
      overrides: { forced: [{ gateId: 'G6', reason: '', operator: 'me' }], waivers: [], envDrift: false },
      priorVerdicts: [
        { stage: 'A', gateId: 'G1', ruleId: 'G1/A', status: 'pass' },
        { stage: 'A', gateId: 'G2', ruleId: 'G2/A', status: 'pass' },
        { stage: 'PUB', gateId: 'G25', ruleId: 'G25/A', status: 'pass' }
      ]
    })
  )
  assert.ok(has(vs, 'G31/DELIVER-FORCE-NO-REASON'))
})

test('GT-G31-03 forced 却声称 qualified / envDrift 却 qualified → DELIVER-CLAIMED-QUALIFIED', () => {
  const base = {
    priorVerdicts: [
      { stage: 'A', gateId: 'G1', ruleId: 'G1/A', status: 'pass' },
      { stage: 'A', gateId: 'G2', ruleId: 'G2/A', status: 'pass' },
      { stage: 'PUB', gateId: 'G25', ruleId: 'G25/A', status: 'pass' }
    ],
    fingerprint: { status: 'qualified', entry: 'full' }
  }
  assert.ok(
    has(
      run(
        ctx({
          ...base,
          overrides: { forced: [{ gateId: 'G6', reason: 'demo', operator: 'me' }], waivers: [], envDrift: false }
        })
      ),
      'G31/DELIVER-CLAIMED-QUALIFIED'
    )
  )
  assert.ok(
    has(run(ctx({ ...base, overrides: { forced: [], waivers: [], envDrift: true } })), 'G31/DELIVER-CLAIMED-QUALIFIED')
  )
})

test('GT-G31-04 waiver 缺审批方或已过期 → DELIVER-WAIVER-INVALID', () => {
  const okPrior = [
    { stage: 'A', gateId: 'G1', ruleId: 'G1/A', status: 'pass' },
    { stage: 'A', gateId: 'G2', ruleId: 'G2/A', status: 'pass' },
    { stage: 'PUB', gateId: 'G25', ruleId: 'G25/A', status: 'pass' }
  ]
  const expired = run(
    ctx({
      priorVerdicts: okPrior,
      overrides: {
        forced: [],
        waivers: [{ subject: 'a', approver: 'b', expiresAtVersion: '0.0.1', gateId: 'G3', ruleId: 'G3/X' }],
        envDrift: false
      }
    })
  )
  assert.ok(has(expired, 'G31/DELIVER-WAIVER-INVALID'))
  const samePerson = run(
    ctx({
      priorVerdicts: okPrior,
      overrides: {
        forced: [],
        waivers: [{ subject: 'a', approver: 'a', expiresAtVersion: '9.9.9', gateId: 'G3', ruleId: 'G3/X' }],
        envDrift: false
      }
    })
  )
  assert.ok(has(samePerson, 'G31/DELIVER-WAIVER-INVALID'))
})

test('GT-G31-05 GT-G31-09 非 pass / 故障注入 → 阻断', () => {
  const nonPass = run(
    ctx({
      priorVerdicts: [
        { stage: 'A', gateId: 'G1', ruleId: 'G1/A', status: 'pass' },
        { stage: 'A', gateId: 'G2', ruleId: 'G2/A', status: 'pass' },
        { stage: 'PUB', gateId: 'G25', ruleId: 'G25/A', status: 'pass' },
        { gateId: 'G17', ruleId: 'G17/GATE-NOT-IMPLEMENTED', status: 'not-implemented' }
      ]
    })
  )
  assert.ok(has(nonPass, 'G31/DELIVER-NEEDS-EVIDENCE'))
  const injected = run(
    ctx({
      priorVerdicts: [
        { stage: 'A', gateId: 'G1', ruleId: 'G1/A', status: 'pass' },
        { stage: 'A', gateId: 'G2', ruleId: 'G2/A', status: 'pass' },
        { stage: 'PUB', gateId: 'G25', ruleId: 'G25/A', status: 'pass' }
      ],
      faultInjection: { dropFlags: ['--strict'] }
    })
  )
  assert.ok(has(injected, 'G31/DELIVER-FAULT-INJECTION'))
})

test('GT-G31-08 entry=render 的产物被拒', () => {
  const vs = run(
    ctx({
      priorVerdicts: [
        { stage: 'A', gateId: 'G1', ruleId: 'G1/A', status: 'pass' },
        { stage: 'A', gateId: 'G2', ruleId: 'G2/A', status: 'pass' },
        { stage: 'PUB', gateId: 'G25', ruleId: 'G25/A', status: 'pass' }
      ],
      entry: 'render'
    })
  )
  assert.ok(has(vs, 'G31/DELIVER-ENTRY-RENDER'))
})

const { fingerprint: deliveryFingerprint, capture } = deliveryFixture(plan() as never, { id: 'x' })
test('GR-G31-02 全绿的交付产物通过', () => {
  const vs = run(
    ctx({
      fingerprint: deliveryFingerprint,
      capture,
      priorVerdicts: [
        { stage: 'A', gateId: 'G1', ruleId: 'G1/A', status: 'pass' },
        { stage: 'A', gateId: 'G2', ruleId: 'G2/A', status: 'pass' },
        { stage: 'PUB', gateId: 'G25', ruleId: 'G25/A', status: 'pass' }
      ]
    })
  )
  assert.ok(has(vs, 'G31/DELIVER-OK'))
})

test('GT-G31-STAGE 编号相同也不能跨阶段替代执行证据', () => {
  const priorVerdicts = [
    ['G3', 'A'],
    ['G3', 'M'],
    ['G11', 'B'],
    ['G11', 'C'],
    ['G11', 'M']
  ].map(([gateId, stage]) => ({ gateId, stage, ruleId: gateId + '/OK', status: 'pass' }))
  const check = (rows: typeof priorVerdicts) => run(ctx({ plan: plan({ gates: ['G3', 'G11'] }), priorVerdicts: rows }))
  assert.ok(!has(check(priorVerdicts), 'G31/DELIVER-GATE-SKIP'))
  for (const missing of priorVerdicts)
    assert.ok(has(check(priorVerdicts.filter((r) => r !== missing)), 'G31/DELIVER-GATE-SKIP'))
})

test('GT-G31-FAKE-SKIP 仅声明跳过不能替代前段阻断证据', () => {
  const vs = run(
    ctx({
      plan: plan({ gates: ['G3'] }),
      skippedByBlock: ['G3'],
      priorVerdicts: [{ stage: 'A', gateId: 'G3', ruleId: 'G3/THEME-OK', status: 'pass' }]
    })
  )
  assert.ok(has(vs, 'G31/DELIVER-GATE-SKIP'))
})
test('发布审计拒绝缺指纹、虚报执行、隐藏强制操作及豁免', () => {
  const priorVerdicts = deliveryFingerprint.gatesExecuted.map((gateId) => ({
    gateId,
    stage: gateId === 'G25' ? 'PUB' : 'A',
    status: 'pass'
  }))
  for (const fingerprint of [
    undefined,
    { ...deliveryFingerprint, gatesExecuted: [] },
    { ...deliveryFingerprint, forcedGates: [{ gateId: 'G2' }] },
    { ...deliveryFingerprint, waivers: [{ gateId: 'G1' }] },
    { ...deliveryFingerprint, envDriftAllowed: true }
  ]) {
    const vs = run(ctx({ priorVerdicts, fingerprint }))
    assert.ok(has(vs, 'G31/DELIVER-NEEDS-EVIDENCE'))
    assert.ok(!has(vs, 'G31/DELIVER-OK'))
  }
})

test('豁免截止版本包含当前版本，非法版本不得放行', () => {
  for (const expiresAtVersion of ['0.1.0', '0.0.9', '99.0.0bogus']) {
    const waivers = [{ subject: 'a', approver: 'b', expiresAtVersion, gateId: 'G3', ruleId: 'G3/X' }]
    const vs = run(ctx({ overrides: { forced: [], waivers, envDrift: false } }))
    assert.equal(has(vs, 'G31/DELIVER-WAIVER-INVALID'), expiresAtVersion !== '0.1.0')
  }
})

test('交付指纹必须核对实际计划、进程结果与设备，缺失和冲突分开记录', () => {
  const priorVerdicts = deliveryFingerprint.gatesExecuted.map((gateId) => ({
    gateId,
    stage: gateId === 'G25' ? 'PUB' : 'A',
    status: 'pass'
  }))
  const check = (over: Record<string, unknown>) =>
    run(ctx({ priorVerdicts, fingerprint: deliveryFingerprint, capture, ...over })).find(
      (v) => v.ruleId === 'G31/DELIVER-NEEDS-EVIDENCE'
    )?.status
  for (const changes of [
    { planDigest: 'wrong' },
    { width: 1 },
    { workers: 2 },
    { rasterBackend: 'chrome-swiftshader' },
    { seed: 9 },
    { captureModeActual: 'beginframe' }
  ]) {
    assert.equal(check({ fingerprint: { ...deliveryFingerprint, ...changes } }), 'block')
  }
  assert.equal(check({ capture: { ...capture, exitCode: 1 } }), 'block')
  assert.equal(check({ capture: undefined }), 'needs-evidence')
  assert.equal(check({ fingerprint: { ...deliveryFingerprint, planDigest: undefined } }), 'needs-evidence')
})
