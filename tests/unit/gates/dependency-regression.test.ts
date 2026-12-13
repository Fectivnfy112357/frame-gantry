import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { dependencyRegressionGate } from '../../../packages/engine/gates/src/publish/dependency-regression.ts'
import { DEFAULT_THRESHOLDS } from '../../../packages/engine/schema/src/index.ts'

const plan = (over: any = {}) => ({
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
  gates: ['G27'],
  encodeSpec: {},
  envDrift: false,
  roundingLog: [],
  ...over
})
const report = (over: any = {}) => ({
  status: 'pass',
  sequentialRerender: { status: 'pass' },
  seek: { status: 'pass' },
  spec: { status: 'pass' },
  validator: { status: 'pass' },
  ...over
})
const run = (over: any = {}, planOver: any = {}) =>
  dependencyRegressionGate.run({
    stage: 'PUB',
    plan: plan(planOver),
    project: { id: 'x' },
    manifestSet: new Map(),
    root: process.cwd(),
    workDir: process.cwd(),
    overrides: { forced: [], waivers: [], envDrift: false },
    ...over
  }) as Array<{ ruleId: string; status: string; current?: string }>
const has = (vs: any[], rule: string, status: string) => vs.some((v) => v.ruleId === rule && v.status === status)
const withBaseline = (diffFiles: string[], r?: any) => ({
  publish: { baseline: { available: true, ref: 'main', diffFiles }, ...(r ? { regressionReport: r } : {}) }
})

test('GN-G27-00 没有 diff 基准（main 不可用）→ needs-evidence（不得当成免检）', () => {
  const vs = run({ publish: { baseline: { available: false } } })
  assert.ok(has(vs, 'G27/PUB-BASELINE-UNAVAILABLE', 'needs-evidence'), JSON.stringify(vs))
})

test('GR-G27-01 lockfile 没动 → 免检 pass', () => {
  const vs = run(withBaseline(['components/shots/x/src/index.ts']))
  assert.ok(has(vs, 'G27/PUB-NO-DIFF', 'pass'), JSON.stringify(vs))
  assert.ok(vs[0]!.current!.includes('main'), JSON.stringify(vs[0]))
})

test('GT-G27-01 有 diff 无报告 → block', () => {
  assert.ok(has(run(withBaseline(['package-lock.json'])), 'G27/PUB-REGRESSION-MISSING', 'block'))
})

test('GT-G27-02 报告缺 seek 项 → block', () => {
  const bad = report()
  delete (bad as any).seek
  assert.ok(has(run(withBaseline(['package-lock.json'], bad)), 'G27/PUB-REPORT-INCOMPLETE', 'block'))
})

test('GT-G27-02b 报告 status=fail → block', () => {
  assert.ok(
    has(run(withBaseline(['package-lock.json'], report({ status: 'fail' }))), 'G27/PUB-REGRESSION-FAILED', 'block')
  )
})

test('GT-G27-03 新依赖缺许可字符串 → block', () => {
  const bad = report({ newDependencies: [{ name: 'left-pad', version: '1.0.0', license: '' }] })
  assert.ok(has(run(withBaseline(['package-lock.json'], bad)), 'G27/PUB-DEP-LICENSE', 'block'))
})

test('GT-G27-04 项目含 three 组件但报告没有 3d 链路 → block', () => {
  const vs = run(withBaseline(['package-lock.json'], report({ hostChains: ['pixi'] })), {
    envRequirement: { requiresWebGL: true, requiresThree: true, requiresPixi: false, browserPathVar: 'none' }
  })
  assert.ok(has(vs, 'G27/PUB-HOST-CHAIN-3D', 'block'), JSON.stringify(vs))
})

test('GR-G27-02 报告四类齐全且许可齐全 → pass', () => {
  const ok = report({ newDependencies: [{ name: 'left-pad', version: '1.0.0', license: 'MIT' }] })
  assert.ok(has(run(withBaseline(['package-lock.json'], ok)), 'G27/PUB-OK', 'pass'))
})

test('GT-G27-05 报告形态不合法（项里 status 不是 pass/fail）→ REPORT-MALFORMED block', () => {
  const bad = report({ sequentialRerender: { status: 'unknown' } })
  const vs = run(withBaseline(['package-lock.json'], bad))
  assert.ok(has(vs, 'G27/PUB-REPORT-MALFORMED', 'block'), JSON.stringify(vs))
})

test('GT-G27-06 报告自称 pass 但某一项 fail → REPORT-INCONSISTENT block', () => {
  const bad = report({ seek: { status: 'fail' } })
  const vs = run(withBaseline(['package-lock.json'], bad))
  assert.ok(has(vs, 'G27/PUB-REPORT-INCONSISTENT', 'block'), JSON.stringify(vs))
})

test('GT-G27-07 模板不是可交付报告：占位符被 schema 拒绝', () => {
  const template = JSON.parse(
    readFileSync(join(process.cwd(), 'components/registry/regression-report.template.json'), 'utf8')
  )
  const vs = run(withBaseline(['package-lock.json'], template))
  assert.ok(has(vs, 'G27/PUB-REPORT-MALFORMED', 'block'), JSON.stringify(vs))
})

test('GR-G27-03 仓库里的真实回归报告过 schema（不是只在测试里构造得出来）', () => {
  const real = JSON.parse(readFileSync(join(process.cwd(), 'components/registry/regression-report.json'), 'utf8'))
  const vs = run(withBaseline(['package-lock.json'], real))
  assert.ok(has(vs, 'G27/PUB-OK', 'pass'), JSON.stringify(vs))
})
