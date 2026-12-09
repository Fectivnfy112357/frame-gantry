import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { g25 } from '@framegantry/gates/publish/g25-publish'
import { DEFAULT_THRESHOLDS } from '@framegantry/schema'

const root = fileURLToPath(new URL('../../../', import.meta.url))

const manifestOf = {
  manifestVersion: '1.1.0',
  id: 'shot.x',
  version: '1.0.0',
  granularity: 'shot',
  modality: 'three',
  inputs: [],
  children: null,
  themeTokens: { consumes: [], optional: [] },
  assets: [],
  license: null,
  timing: {},
  randomness: { usesSeed: false },
  acceptance: {},
  capabilities: { requiresWebGL: true, requiresThree: true, requiresPixi: false, perFrameRender: true },
  drawContract: { perFrameRender: true, awaitReady: true, deterministic: true },
  failureHints: {}
}

const plan = {
  compositionId: 'x',
  compositionWidth: 320,
  compositionHeight: 240,
  components: [{ id: 'shot.x', version: '1.0.0', startFrame: 0, endFrame: 24 }],
  thresholds: DEFAULT_THRESHOLDS
}

function runWithSource(name: string, source: string) {
  const dir = join(root, 'out/gates/g25-asset-ref', name)
  rmSync(dir, { recursive: true, force: true })
  const comp = join(dir, 'src/components/shots/x')
  mkdirSync(join(comp, 'src'), { recursive: true })
  writeFileSync(join(comp, 'manifest.json'), JSON.stringify(manifestOf, null, 2))
  writeFileSync(join(comp, 'src/index.ts'), source)
  const vs = g25.run({
    stage: 'PUB',
    plan,
    project: { id: 'x', theme: { base: 'dark-grid' } },
    manifestSet: new Map([['shot.x@1.0.0', manifestOf]]),
    root: dir,
    workDir: dir,
    overrides: { forced: [], waivers: [], envDrift: false },
    componentDirs: { 'shot.x': comp },
    artifact: { themeResolved: { id: 'dark-grid', tokens: {} } },
    publish: {
      baseline: { available: true, ref: 'main', diffFiles: [] },
      contractTests: [
        {
          componentId: 'shot.x',
          version: '1.0.0',
          runs: [
            { theme: 'dark-grid', subject: 'a', passed: true },
            { theme: 'light-plain', subject: 'b', passed: true }
          ]
        }
      ],
      bundleInputs: {}
    },
    rawCalls: []
  } as never) as Array<{ ruleId: string; status: string; current?: string }>
  return vs
}

/**
 * 设计 §10.4「资产引用的静态可枚举性」：资产取用入口的参数必须是字符串字面量
 * 或字面量集合的成员访问；拼接、模板串、变量即阻断。
 */
test('GT-G25-ASSETREF-01 拼接路径 → 阻断', () => {
  const vs = runWithSource(
    'concat',
    "export default { mount(el, o) { const n = 'x'; return o.asset('assets/' + n + '.glb') } }"
  )
  const hit = vs.find((v) => v.ruleId === 'G25/PUB-ASSET-REF-DYNAMIC')
  assert.ok(hit, JSON.stringify(vs))
  assert.equal(hit?.status, 'block')
})

test('GT-G25-ASSETREF-02 模板串插值 → 阻断', () => {
  const source =
    'export default { mount(el, o) { ' +
    'const n = "x"; return o.asset(' +
    String.fromCharCode(96) +
    'assets/${' +
    'n}.glb' +
    String.fromCharCode(96) +
    ') } }'
  const vs = runWithSource('template', source)
  assert.ok(
    vs.some((v) => v.ruleId === 'G25/PUB-ASSET-REF-DYNAMIC' && v.status === 'block'),
    JSON.stringify(vs)
  )
})

test('GT-G25-ASSETREF-03 变量直接传入 → 阻断', () => {
  const vs = runWithSource(
    'variable',
    "const p = 'assets/x.glb'; export default { mount(el, o) { return o.asset(p) } }"
  )
  assert.ok(
    vs.some((v) => v.ruleId === 'G25/PUB-ASSET-REF-DYNAMIC' && v.status === 'block'),
    JSON.stringify(vs)
  )
})

test('GR-G25-ASSETREF-04 字面量与字面量集合的成员访问 → 放行', () => {
  const ok = runWithSource(
    'literal',
    [
      "const PATHS = ['assets/a.glb', 'assets/b.glb']",
      "const NAMED = { body: 'assets/body.glb' }",
      'export default { mount(el, o) {',
      "  o.asset('assets/lit.glb')",
      '  o.asset(PATHS[0])',
      '  o.asset(NAMED.body)',
      '} }'
    ].join(String.fromCharCode(10))
  )
  assert.deepEqual(
    ok.filter((v) => v.ruleId === 'G25/PUB-ASSET-REF-DYNAMIC'),
    [],
    JSON.stringify(ok)
  )
})
