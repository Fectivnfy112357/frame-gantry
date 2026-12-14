import test from 'node:test'
import assert from 'node:assert/strict'
import { parseThemeViolations } from '../../../packages/engine/runtime/src/index.ts'
import { themeUsageGate } from '../../../packages/engine/gates/src/mid/theme-usage.ts'
import { DEFAULT_THRESHOLDS } from '../../../packages/engine/schema/src/index.ts'

const MARK = '__renderSdk:theme-guard-channel'
const VIOLATION = '__renderSdk:theme-violation {"instance":"/main","token":"color.accent"}'

test('哨兵存在且无越权行 → 观测到 0 次（[]）', () => {
  const log = 'noise line\n' + MARK + '\n其他输出'
  assert.deepEqual(parseThemeViolations(log), [])
})

test('哨兵存在且有越权行 → 解析出实例与 token', () => {
  const log = MARK + '\n' + VIOLATION
  assert.deepEqual(parseThemeViolations(log), [{ instance: '/main', token: 'color.accent' }])
})

test('日志非空但没有哨兵 → null（不得当成 0 次越权读）', () => {
  const log = 'GET /index.html 200\nframe 0 done\n' + VIOLATION
  assert.equal(parseThemeViolations(log), null, '没有 guard 通道标记时不能判 0 次')
})

test('空日志 → null', () => {
  assert.equal(parseThemeViolations(''), null)
})

const plan = {
  planVersion: '0.2.0',
  sdkVersion: '0.1.1',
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
  gates: [],
  encodeSpec: {},
  envDrift: false,
  roundingLog: []
}
const run = (log: string) =>
  themeUsageGate.run({
    stage: 'M',
    plan,
    project: { id: 'x' },
    manifestSet: new Map(),
    root: '/tmp',
    workDir: '/tmp',
    overrides: { forced: [], waivers: [], envDrift: false },
    themeViolations: parseThemeViolations(log)
  } as never) as Array<{ ruleId: string; status: string }>
const has = (vs: Array<{ ruleId: string; status: string }>, rule: string, status: string) =>
  vs.some((v) => v.ruleId === rule && v.status === status)

test('GT-G03-09 日志非空但 guard 无输出 → G3/THEME-GUARD-UNOBSERVED needs-evidence（不是 pass）', () => {
  const vs = run('GET /index.html 200\nframe 0 done\n')
  assert.ok(has(vs, 'G3/THEME-GUARD-UNOBSERVED', 'needs-evidence'), JSON.stringify(vs))
  assert.ok(!has(vs, 'G3/THEME-GUARD-OK', 'pass'), '没有哨兵时绝不允许给 pass')
})

test('GR-G03-04 哨兵存在且无越权 → G3/THEME-GUARD-OK pass', () => {
  const vs = run(MARK + '\nframe 0 done')
  assert.ok(has(vs, 'G3/THEME-GUARD-OK', 'pass'), JSON.stringify(vs))
})

test('GT-G03-10 哨兵存在且有越权行 → G3/THEME-UNAUTHORIZED-READ block', () => {
  const vs = run(MARK + '\n' + VIOLATION)
  assert.ok(has(vs, 'G3/THEME-UNAUTHORIZED-READ', 'block'), JSON.stringify(vs))
})
test('仅有截断或错误格式的越权行时缺证据，其他实例的有效违规仍阻断', () => {
  for (const row of ['{', '{"instance":"a","token":2}', 'null', '']) {
    const broken = MARK + '\n__renderSdk:theme-violation ' + row
    assert.ok(has(run(broken), 'G3/THEME-GUARD-UNOBSERVED', 'needs-evidence'))
    assert.ok(has(run(broken + '\n' + VIOLATION), 'G3/THEME-UNAUTHORIZED-READ', 'block'))
  }
})
