import { fileURLToPath } from 'node:url'
import test from 'node:test'
import assert from 'node:assert/strict'
import { g24 } from '../../../packages/engine/gates/src/post/g24-requests.ts'
import { DEFAULT_THRESHOLDS } from '../../../packages/engine/schema/src/index.ts'

const root = fileURLToPath(new URL('../../../', import.meta.url))
const plan = {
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
  gates: ['G24'],
  encodeSpec: {},
  envDrift: false,
  roundingLog: []
}
const rec = (path: string, count = 1) => ({ method: 'GET', path, status: 200, count, origin: 'server-log' as const })
const manifest = {
  id: 'shot.x',
  version: '1.0.0',
  assets: [{ path: 'media/clip.mp4', sha256: 'a'.repeat(64), bytes: 1, required: true }]
}

const run = (over: any = {}) =>
  g24.run({
    stage: 'P',
    plan,
    project: { id: 'x' },
    manifestSet: new Map([['shot.x@1.0.0', manifest]]),
    root,
    workDir: root + 'out/gates/g24-unit',
    overrides: { forced: [], waivers: [], envDrift: false },
    ...over
  }) as Array<{ ruleId: string; status: string }>
const has = (vs: any[], rule: string, status: string) => vs.some((v) => v.ruleId === rule && v.status === status)
const reqs = (server: any[], page: any[] | null = null, available = true) => ({
  requests: { available, server, ...(page ? { page } : {}) }
})

test('SIL-06-b 日志不可读 → needs-evidence（不得当 0 请求）', () => {
  const vs = run(reqs([], null, false))
  assert.ok(has(vs, 'G24/REQ-LOG-UNAVAILABLE', 'needs-evidence'), JSON.stringify(vs))
})

test('GR-G24-01 只有 favicon 与宿主自身文件 → pass', () => {
  const vs = run(reqs([rec('favicon.ico'), rec('index.html'), rec('vendor/gsap.min.js')]))
  assert.ok(has(vs, 'G24/REQ-OK', 'pass'), JSON.stringify(vs))
})

test('GT-G24-01 未声明本地请求：默认 warn，严格模式 block', () => {
  const soft = run(reqs([rec('assets/extra-frame.png', 4)]))
  assert.ok(has(soft, 'G24/REQ-UNDECLARED', 'warn'), JSON.stringify(soft))
  assert.ok(!soft.some((v) => v.status === 'block'))
  assert.ok(!has(soft, 'G24/REQ-OK', 'pass'), '有未声明请求时不得再给 pass')
  const strict = run({
    ...reqs([rec('assets/extra-frame.png', 4)]),
    overrides: { forced: [], waivers: [], envDrift: false, strictIsolation: true }
  })
  assert.ok(has(strict, 'G24/REQ-UNDECLARED', 'block'), JSON.stringify(strict))
})

test('GT-G24-02 外网请求 → block（不论是否严格模式）', () => {
  const vs = run(reqs([rec('https://cdn.example.com/lib.js')]))
  assert.ok(has(vs, 'G24/REQ-EXTERNAL', 'block'), JSON.stringify(vs))
})

test('GT-G24-03 components/shared/ 被引用 → 合法', () => {
  const vs = run(reqs([rec('components/shared/util.js')]))
  assert.ok(has(vs, 'G24/REQ-OK', 'pass'), JSON.stringify(vs))
})

test('GT-G24-04 两来源分歧 → REQ-SOURCE-DIVERGE warn，裁决仍以服务器日志为准', () => {
  const vs = run(
    reqs(
      [rec('index.html')],
      [{ method: 'GET', path: 'phantom.js', status: 200, count: 1, origin: 'page-observer' as const }]
    )
  )
  assert.ok(has(vs, 'G24/REQ-SOURCE-DIVERGE', 'warn'), JSON.stringify(vs))
  // P3-1：有 warn 就不能再补 pass（同一结果自相矛盾）
  assert.ok(!has(vs, 'G24/REQ-OK', 'pass'), JSON.stringify(vs))
  assert.ok(!vs.some((v) => v.status === 'block'), JSON.stringify(vs))
})

test('GR-G24-02 manifest 声明的资产被请求 → 合法（严格模式下也不拦）', () => {
  const vs = run({
    ...reqs([rec('media/clip.mp4')]),
    overrides: { forced: [], waivers: [], envDrift: false, strictIsolation: true }
  })
  assert.ok(has(vs, 'G24/REQ-OK', 'pass'), JSON.stringify(vs))
})
