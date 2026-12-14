import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { contractVersionGate } from '../../../packages/engine/gates/src/publish/contract-version.ts'
import { DEFAULT_THRESHOLDS, PLAN_VERSION, SDK_VERSION } from '../../../packages/engine/schema/src/index.ts'

const root = process.cwd()
const fx = (p: string) => JSON.parse(readFileSync(join(root, 'tests/fixtures/gates/contract-version', p), 'utf8'))

const plan = (over: Record<string, unknown> = {}) => ({
  planVersion: PLAN_VERSION,
  sdkVersion: SDK_VERSION,
  fps: 24,
  compositionId: 'x',
  compositionWidth: 320,
  compositionHeight: 240,
  outputWidth: 320,
  outputHeight: 240,
  reproStrategy: 'none',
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
  gates: ['G30'],
  encodeSpec: {},
  envDrift: false,
  roundingLog: [],
  ...over
})

const run = (over: Record<string, unknown> = {}, planOver: Record<string, unknown> = {}) =>
  contractVersionGate.run({
    stage: 'PUB',
    plan: plan(planOver),
    project: { id: 'x' },
    manifestSet: new Map(),
    root,
    workDir: root,
    overrides: { forced: [], waivers: [], envDrift: false },
    ...over
  } as never) as Array<{ ruleId: string; status: string; current?: string; remediation?: string }>

const has = (vs: Array<{ ruleId: string; status: string }>, rule: string, status: string) =>
  vs.some((v) => v.ruleId === rule && v.status === status)

test('GR-G30-01 当前实现：快照、版本号、文档字段集合三处一致 → pass', () => {
  const vs = run()
  assert.ok(has(vs, 'G30/PUB-OK', 'pass'), JSON.stringify(vs))
  assert.equal(
    vs.some((v) => v.status === 'block'),
    false,
    JSON.stringify(vs)
  )
})

test('GT-G30-01 删字段不升主版本 → VERSION-BREAK block', () => {
  const vs = run({ root: join(root, 'tests/fixtures/gates/contract-version/must-fail/contract-break') })
  assert.ok(has(vs, 'G30/PUB-VERSION-BREAK', 'block'), JSON.stringify(vs))
  const v = vs.find((x) => x.ruleId === 'G30/PUB-VERSION-BREAK')
  assert.match(String(v?.current), /colorMatrixLegacy/)
  assert.ok(v?.remediation && v.remediation.length > 10, 'block 必须给可执行 remediation')
})

test('GT-G30-02 快照版本不符 → MIGRATION-MISSING block', () => {
  const vs = run({ root: join(root, 'tests/fixtures/gates/contract-version/must-fail/migration-gap') })
  assert.ok(has(vs, 'G30/PUB-MIGRATION-MISSING', 'block'), JSON.stringify(vs))
  assert.match(String(vs.find((x) => x.ruleId === 'G30/PUB-MIGRATION-MISSING')?.current), /0\.1\.5/)
})

test('发布说明缺失标为缺证据，当前契约只有版本而无变动说明则阻断', () => {
  const dir = join(root, 'out')
  mkdirSync(dir, { recursive: true })
  const isolated = mkdtempSync(join(dir, 'release-notes-'))
  assert.ok(has(run({ root: isolated }), 'G30/PUB-RELEASE-NOTES', 'needs-evidence'))
  const notes = 'doc/reference/releases.md'
  mkdirSync(join(isolated, 'doc/reference'), { recursive: true })
  writeFileSync(
    join(isolated, notes),
    readFileSync(join(root, notes), 'utf8').replace(/^- `plan@.*$/m, '- `plan@' + PLAN_VERSION + '` ')
  )
  const v = run({ root: isolated }).find((v) => v.ruleId === 'G30/PUB-RELEASE-NOTES')
  assert.equal(v?.status, 'block')
  assert.equal(v.current, 'undocumented: plan')
})

test('GT-G30-02b 消费了旧 planVersion 的 plan → PLAN-UNSUPPORTED block（不得尽力解析）', () => {
  const f = fx('must-fail/plan-version.json')
  const vs = run({}, { planVersion: f.planVersion })
  assert.ok(has(vs, 'G30/PUB-PLAN-UNSUPPORTED', 'block'), JSON.stringify(vs))
})

test('GT-G30-03 plan.sdkVersion 主版本与当前不符 → SDK-MAJOR block', () => {
  const f = fx('must-fail/sdk-major.json')
  const vs = run({}, { sdkVersion: f.sdkVersion })
  assert.ok(has(vs, 'G30/PUB-SDK-MAJOR', 'block'), JSON.stringify(vs))
})

test('GT-G30-03b 根 package.json 的 version 与 SDK_VERSION 漂移 → VERSION-DRIFT block', () => {
  const vs = run({ root: join(root, 'tests/fixtures/gates/contract-version/must-fail/version-drift') })
  assert.ok(has(vs, 'G30/PUB-VERSION-DRIFT', 'block'), JSON.stringify(vs))
})

test('GT-G30-04 缺契约快照 → needs-evidence（不得当成通过）', () => {
  const vs = run({ root: join(root, 'tests/fixtures/gates/contract-version/must-pass') })
  assert.ok(has(vs, 'G30/PUB-CONTRACT-SNAPSHOT-MISSING', 'needs-evidence'), JSON.stringify(vs))
  assert.equal(has(vs, 'G30/PUB-OK', 'pass'), false)
})

test('GT-G30-04b 文档不可读 → SCHEMA-DRIFT 记 needs-evidence，不是 pass', () => {
  const vs = run({ root: join(root, 'tests/fixtures/gates/contract-version/must-pass') })
  assert.ok(has(vs, 'G30/PUB-SCHEMA-DRIFT', 'needs-evidence'), JSON.stringify(vs))
})
