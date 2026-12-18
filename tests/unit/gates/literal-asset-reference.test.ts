import { sampleRuns } from '../../helpers/contract-runs.ts'
import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { componentPublicationGate } from '@framegantry/gates/publish/component-publication'
import { DEFAULT_THRESHOLDS } from '@framegantry/schema'

const root = fileURLToPath(new URL('../../../', import.meta.url))

const manifestOf = {
  manifestVersion: '1.2.0',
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

type SceneFixture = {
  source: string
  assets: Array<{ path: string; sha256: string; bytes: number; kind: 'scene' | 'model-doc'; required?: boolean }>
  bindingName?: string
}
function runWithSource(name: string, source: string, scene?: SceneFixture) {
  const dir = join(root, 'out/gates/componentPublicationGate-asset-ref', name)
  rmSync(dir, { recursive: true, force: true })
  const comp = join(dir, 'components/shots/x')
  mkdirSync(join(comp, 'src'), { recursive: true })
  const manifest = { ...manifestOf, assets: scene?.assets ?? [] }
  writeFileSync(join(comp, 'manifest.json'), JSON.stringify(manifest, null, 2))
  writeFileSync(join(comp, 'src/index.ts'), source)
  if (scene) writeFileSync(join(comp, 'src', scene.bindingName ?? 'scene-inputs.json'), scene.source)
  const vs = componentPublicationGate.run({
    stage: 'PUB',
    plan,
    project: { id: 'x', theme: { base: 'dark-grid' } },
    manifestSet: new Map([['shot.x@1.0.0', manifest]]),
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
          runs: sampleRuns()
        }
      ],
      bundleInputs: {}
    }
  } as never) as Array<{ ruleId: string; status: string; current?: string }>
  return vs
}

/**
 * 「资产引用的静态可枚举性」：资产取用入口的参数必须是字符串字面量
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

test('scene-bound static asset refs use the actual component import and declared typed paths', () => {
  const gorge = join(root, 'components/shots/scene-gorge')
  const manifest = JSON.parse(readFileSync(join(gorge, 'manifest.json'), 'utf8'))
  const used = readFileSync(join(gorge, 'src/index.ts'), 'utf8')
  const fixture = { source: readFileSync(join(gorge, 'src/scene-inputs.json'), 'utf8'), assets: manifest.assets }
  const isDynamic = ({ ruleId }: { ruleId: string }) => ruleId === 'G25/PUB-ASSET-REF-DYNAMIC'
  assert.ok(!runWithSource('bound-gorge', used, fixture).some(isDynamic))
  const mismatches = [
    [
      'other-file',
      used.replace('./scene-inputs.json', './arbitrary.json'),
      { ...fixture, bindingName: 'arbitrary.json' }
    ],
    ['unregistered-key', used.replace('SCENE_INPUTS.models.spire', 'SCENE_INPUTS.models.missing'), fixture],
    ['dynamic-member', used.replace('SCENE_INPUTS.models.spire', 'SCENE_INPUTS.models[name]'), fixture],
    ['shadowed-import', used.replace('async mount(el, opts)', 'async mount(el, opts, SCENE_INPUTS)'), fixture],
    [
      'shadowed-literal',
      used.replace(
        'async mount(el, opts) {',
        "async mount(el, opts) { const SCENE_INPUTS = { scene: 'assets/missing.json' };"
      ),
      fixture
    ],
    [
      'import-comment',
      used.replace(
        "import SCENE_INPUTS from './scene-inputs.json'",
        "// import SCENE_INPUTS from './scene-inputs.json'"
      ),
      fixture
    ],
    [
      'undeclared-path',
      used,
      { ...fixture, assets: fixture.assets.filter(({ path }: { path: string }) => !path.includes('spire')) }
    ],
    [
      'wrong-kind',
      used,
      { ...fixture, assets: fixture.assets.map((asset: { kind: string }) => ({ ...asset, kind: 'scene' })) }
    ]
  ] as const
  for (const [name, source, scene] of mismatches) assert.ok(runWithSource(name, source, scene).some(isDynamic), name)
})
