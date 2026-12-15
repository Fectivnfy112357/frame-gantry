import { sampleRuns, samplePublish } from '../../helpers/contract-runs.ts'
import { fileURLToPath } from 'node:url'
import test from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, mkdirSync, readFileSync, writeFileSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { componentPublicationGate } from '@framegantry/gates/publish/component-publication'
import { themeIsolationGate } from '@framegantry/gates/publish/theme-isolation'
import { buildRegistryIndex } from '@framegantry/registry'
import { DEFAULT_THRESHOLDS } from '@framegantry/schema'

const root = fileURLToPath(new URL('../../../', import.meta.url))

const manifestOf = (over: any = {}) => ({
  manifestVersion: '1.2.0',
  id: 'shot.x',
  version: '1.0.0',
  granularity: 'shot',
  modality: 'dom',
  inputs: [],
  children: null,
  themeTokens: { consumes: ['color.surface'], optional: [] },
  assets: [],
  license: { source: 'self', license: 'MIT', redistributable: true },
  timing: { durationFrames: 24 },
  randomness: { usesSeed: false },
  acceptance: {
    maxStillFrames: 0,
    colorDeviation: {
      space: 'srgb',
      metric: 'maxChannelDelta',
      maxDelta: 6,
      sampleRegions: [
        {
          id: 'field',
          frames: 'all',
          rect: { x: 0, y: 0, width: 10, height: 10 },
          expect: { kind: 'solid', token: 'color.surface' }
        }
      ]
    }
  },
  capabilities: { requiresWebGL: false, requiresThree: false, requiresPixi: false, perFrameRender: false },
  drawContract: { perFrameRender: true, awaitReady: true, deterministic: true },
  failureHints: {},
  ...over
})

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
  gates: ['G25'],
  encodeSpec: {
    codec: 'h264',
    pix_fmt: 'yuv420p',
    colorPrimaries: 'bt709',
    colorTransfer: 'bt709',
    colorMatrix: 'bt709',
    streamLayout: 'video'
  },
  envDrift: false,
  roundingLog: []
}

const TOKENS = {
  'color.surface': 'gray900',
  'color.text': 'gray100',
  'color.accent': '#38bdf8',
  'color.muted': '#94a3b8',
  'type.family.body': 'sans-serif',
  'material.roughness': '0.55',
  'material.metalness': '0.2',
  'material.grain': '0.08',
  'light.key.color': '#ffffff',
  'light.key.intensity': '1.4',
  'light.fill.color': '#7fb3ff',
  'light.fill.intensity': '0.5',
  'light.ambient.color': '#22303f',
  'light.ambient.intensity': '0.35',
  'light.shadow.softness': '0.35',
  'camera.fov': '42',
  'camera.near': '0.5',
  'camera.far': '120',
  'post.bloom.threshold': '0.65',
  'post.bloom.strength': '0.35',
  'post.grain.amount': '0.03',
  'post.vignette': '0.25'
}

/**
 * 库真实消费、而这张手写表没有的令牌族：raster.*（起 5 个栅格原子）、
 * material.* 的可选档（clearcoat/transmission/ior/emissive）、post.dof.*（景深三项），以及部件图案的成功色和警告色。
 * 从主题读**键**而不是在这里再抄一份值：抄一份就多一个会漂移的副本，
 * 主题删/改令牌时这里会因为「表里没有」让 GR-G29-01 误红。判据本身不变（仍判未登记字面量）。
 */
const THEME_EXTRA_PREFIXES = ['raster.', 'material.', 'post.dof.', 'line.']
const THEME_PART_COLORS = new Set(['color.success', 'color.warning'])
const THEME_EXTRA_KEYS = Object.keys(
  (
    JSON.parse(readFileSync(join(root, 'components/themes/dark-grid/theme.json'), 'utf8')) as {
      semantic: Record<string, string>
    }
  ).semantic
).filter((k) => THEME_EXTRA_PREFIXES.some((p) => k.startsWith(p)) || THEME_PART_COLORS.has(k))
const G29_TOKENS: Record<string, string> = { ...TOKENS }
for (const k of THEME_EXTRA_KEYS) G29_TOKENS[k] = '#000000'

function mkCase(name: string, opts: any = {}) {
  const dir = join(root, 'out/gates/c-unit', name)
  rmSync(dir, { recursive: true, force: true })
  const dirName = opts.dirName ?? 'x'
  const comp = join(dir, 'components/shots', dirName)
  mkdirSync(join(comp, 'src'), { recursive: true })
  const m = opts.manifest ?? manifestOf()
  writeFileSync(join(comp, 'manifest.json'), JSON.stringify(m, null, 2))
  if (opts.noSrc !== true) writeFileSync(join(comp, 'src/index.ts'), opts.src ?? 'export default { mount() {} }')
  if (opts.indexMode && opts.indexMode !== 'none') {
    const idx = buildRegistryIndex(dir, '2026-12-08T00:00:00.000Z')
    if (opts.indexMode === 'bad') idx.entries[0]!.manifestDigest = 'f'.repeat(64)
    if (opts.indexMode === 'stale') idx.entries = []
    mkdirSync(join(dir, 'components/registry'), { recursive: true })
    writeFileSync(join(dir, 'components/registry/index.json'), JSON.stringify(idx, null, 2))
  }
  return { dir, comp, manifest: m }
}

const publishAll = (ref = 'main', diffFiles = ['components/shots/x/src/index.ts']) => ({
  baseline: { available: true, ref, diffFiles },
  contractTests: [
    {
      componentId: 'shot.x',
      version: '1.0.0',
      runs: sampleRuns()
    }
  ],
  bundleInputs: { 'shot.x@1.0.0': ['components/shots/x/src/index.ts'] }
})

const ctxOf = (c: any, over: any = {}) =>
  ({
    stage: 'PUB',
    plan,
    project: { id: 'x', theme: { base: 'dark-grid' } },
    manifestSet: new Map([[c.manifest.id + '@' + c.manifest.version, c.manifest]]),
    root: c.dir,
    workDir: c.dir,
    overrides: { forced: [], waivers: [], envDrift: false },
    componentDirs: { [c.manifest.id]: c.comp },
    artifact: { themeResolved: { id: 'dark-grid', tokens: TOKENS } },
    publish: publishAll(),
    ...over
  }) as never

const run25 = (c: any, over: any = {}) =>
  componentPublicationGate.run(ctxOf(c, over)) as Array<{ ruleId: string; status: string }>
const has = (vs: any[], rule: string, status: string) => vs.some((v) => v.ruleId === rule && v.status === status)
const blocks = (vs: any[]) => vs.filter((v) => v.status === 'block').map((v) => v.ruleId)

test('GR-G25-01 合法组件入库：所有输入齐备 → 只有 PUB-OK pass', () => {
  const c = mkCase('ok', { indexMode: 'good' })
  const vs = run25(c, { publish: { ...publishAll(), contractTests: samplePublish(c.dir).contractTests } })
  assert.deepEqual(blocks(vs), [])
  assert.ok(has(vs, 'G25/PUB-OK', 'pass'), JSON.stringify(vs))
})

test('GT-G25-01 字段无消费方 → PUB-CONSUMER', () => {
  const c = mkCase('consumer', { indexMode: 'good', manifest: manifestOf({ vignetteStrength: 0.4 }) })
  assert.ok(has(run25(c), 'G25/PUB-CONSUMER', 'block'))
})

test('GT-G25-02 index 与 manifest 不同步 → PUB-INDEX-DIGEST', () => {
  assert.ok(has(run25(mkCase('idx-bad', { indexMode: 'bad' })), 'G25/PUB-INDEX-DIGEST', 'block'))
  assert.ok(has(run25(mkCase('idx-stale', { indexMode: 'stale' })), 'G25/PUB-INDEX-STALE', 'block'))
})

test('GN-G25-INDEX index 不存在 → needs-evidence（不得当已同步）', () => {
  assert.ok(has(run25(mkCase('idx-none', { indexMode: 'none' })), 'G25/PUB-INDEX-MISSING', 'needs-evidence'))
})

test('GT-G25-03 缺 acceptance（schema 不合法）→ PUB-MANIFEST', () => {
  const m = manifestOf()
  delete (m as any).acceptance
  assert.ok(has(run25(mkCase('no-acc', { indexMode: 'good', manifest: m })), 'G25/PUB-MANIFEST', 'block'))
})

test('GT-G25-04 只在一个主题下通过 → PUB-CONTRACT-COVERAGE', () => {
  const c = mkCase('one-theme', { indexMode: 'good' })
  const pub = publishAll()
  pub.contractTests[0]!.runs = sampleRuns().slice(0, 2)
  assert.ok(has(run25(c, { publish: pub }), 'G25/PUB-CONTRACT-COVERAGE', 'block'))
})

test('GT-G25-04b contract test 有失败 → PUB-CONTRACT-FAILED', () => {
  const c = mkCase('ct-fail', { indexMode: 'good' })
  const pub = publishAll()
  pub.contractTests[0]!.runs[1]!.passed = false
  assert.ok(has(run25(c, { publish: pub }), 'G25/PUB-CONTRACT-FAILED', 'block'))
})

test('GT-G25-05 改了框架源码 → PUB-FRAMEWORK-TOUCHED', () => {
  const c = mkCase('touched', { indexMode: 'good' })
  const pub = publishAll('main', ['components/shots/x/src/index.ts', 'packages/engine/gates/src/post/region-colors.ts'])
  assert.ok(has(run25(c, { publish: pub }), 'G25/PUB-FRAMEWORK-TOUCHED', 'block'))
})

test('GT-G25-06 目录名与 id 不符 → PUB-DIR-NAME', () => {
  assert.ok(has(run25(mkCase('dirname', { indexMode: 'good', dirName: 'wrongname' })), 'G25/PUB-DIR-NAME', 'block'))
})

test('GT-G25-07 组件包内联宿主类依赖 → PUB-HOST-INLINE', () => {
  const c = mkCase('inline', { indexMode: 'good' })
  const pub = publishAll()
  pub.bundleInputs['shot.x@1.0.0'] = ['components/shots/x/src/index.ts', 'node_modules/three/build/three.module.js']
  assert.ok(has(run25(c, { publish: pub }), 'G25/PUB-HOST-INLINE', 'block'))
})

test('GT-G25-08 缺 main 基准 → needs-evidence（G25⑥ 不可算不得假装通过）', () => {
  const c = mkCase('nobase', { indexMode: 'good' })
  const vs = run25(c, { publish: { ...publishAll(), baseline: { available: false } } })
  assert.ok(has(vs, 'G25/PUB-BASELINE-UNAVAILABLE', 'needs-evidence'))
})

test('GT-G25-BARREL 组件源码整包导入 → PUB-BARREL-IMPORT', () => {
  const c = mkCase('barrel', { indexMode: 'good', src: "import { x } from '../index'\nexport default { mount() {} }" })
  assert.ok(has(run25(c), 'G25/PUB-BARREL-IMPORT', 'block'))
})

test('GN-G25-ACCEPTANCE ramp 区在 D3 未裁前 → needs-threshold', () => {
  const m = manifestOf()
  m.acceptance.colorDeviation.sampleRegions[0]!.expect = { kind: 'ramp', from: 'color.surface', to: 'color.accent' }
  const vs = run25(mkCase('ramp', { indexMode: 'good', manifest: m }))
  assert.ok(has(vs, 'G25/PUB-ACCEPTANCE', 'needs-threshold'), JSON.stringify(vs))
})

test('GT-G25-BARREL-REAL 真实 PUB 上下文缺 componentDirs → needs-evidence，绝不 pass（reviewer A2）', () => {
  const c = mkCase('barrel-real', {
    indexMode: 'good',
    src: "import { x } from '../index'\nexport default { mount() {} }"
  })
  // 与单测同构（带 componentDirs）→ 必须 block
  assert.ok(has(run25(c), 'G25/PUB-BARREL-IMPORT', 'block'))
  // 与产品旧路径同构（没有 componentDirs）→ 证据不足，且不得给 PASS
  const noDirs = run25(c, { componentDirs: undefined })
  assert.ok(has(noDirs, 'G25/PUB-SOURCE-UNAVAILABLE', 'needs-evidence'), JSON.stringify(noDirs))
  assert.ok(!has(noDirs, 'G25/PUB-OK', 'pass'), '缺组件目录时不得 pass')
})

test('GT-G25-SRC-MISSING 目录在但没有源码 → needs-evidence（无法证明没有 barrel）', () => {
  const vs = run25(mkCase('no-src', { indexMode: 'good', noSrc: true }))
  assert.ok(has(vs, 'G25/PUB-SOURCE-UNAVAILABLE', 'needs-evidence'), JSON.stringify(vs))
  assert.ok(!has(vs, 'G25/PUB-OK', 'pass'))
})

test('GN-G25-CONTRACT 契约报告没覆盖被审计组件 → needs-evidence（不得只看总量）', () => {
  const c = mkCase('ct-missing', { indexMode: 'good' })
  const pub = publishAll()
  pub.contractTests[0]!.componentId = 'shot.other'
  const vs = run25(c, { publish: pub })
  assert.ok(has(vs, 'G25/PUB-CONTRACT-MISSING', 'needs-evidence'), JSON.stringify(vs))
})

const fixture = (file: string) => JSON.parse(readFileSync(join(root, 'tests/fixtures/gates', file), 'utf8'))
const run29 = (over: any = {}) =>
  themeIsolationGate.run({
    stage: 'PUB',
    plan,
    project: { id: 'x', theme: { base: 'dark-grid' }, thresholds: DEFAULT_THRESHOLDS },
    manifestSet: new Map(),
    root,
    workDir: root,
    overrides: { forced: [], waivers: [], envDrift: false },
    artifact: { themeResolved: { id: 'dark-grid', tokens: G29_TOKENS } },
    publish:
      over.publish ??
      (over.root
        ? samplePublish(over.root)
        : { contractTests: JSON.parse(readFileSync(join(root, 'components/registry/contract-tests.json'), 'utf8')) }),
    componentDirs: {},
    ...over
  }) as Array<{ ruleId: string; status: string }>

test('GR-G29-03 lintWaivers 通道：三要素齐全且未过期的登记例外 → 字面量不阻断（P2-3 接线）', () => {
  const dir = join(root, 'out/gates/c-unit/lib-waived')
  rmSync(dir, { recursive: true, force: true })
  const comp = join(dir, 'components/shots/x')
  mkdirSync(join(comp, 'src'), { recursive: true })
  writeFileSync(join(comp, 'manifest.json'), JSON.stringify(manifestOf()))
  writeFileSync(join(comp, 'src/index.ts'), "export default { mount(el) { el.style.background = '#ff0000' } }")
  const bare = run29({ root: dir })
  assert.ok(has(bare, 'G29/PUB-THEME-LITERAL', 'block'), JSON.stringify(bare))
  const waiver = {
    ruleId: 'LINT-THEME-001',
    file: 'components/shots/x/src/index.ts',
    line: 1,
    subject: 'alice',
    approver: 'bob',
    expiresAtVersion: '9.9.9'
  }
  const waived = run29({ root: dir, lintWaivers: [waiver] })
  assert.ok(!has(waived, 'G29/PUB-THEME-LITERAL', 'block'), JSON.stringify(waived))
  assert.ok(has(waived, 'G29/PUB-OK', 'pass'), JSON.stringify(waived))
})

test('GT-G29-04 lintWaivers 过期 → 仍然阻断（登记不是永久豁免）', () => {
  const dir = join(root, 'out/gates/c-unit/lib-waived-expired')
  rmSync(dir, { recursive: true, force: true })
  const comp = join(dir, 'components/shots/x')
  mkdirSync(join(comp, 'src'), { recursive: true })
  writeFileSync(join(comp, 'manifest.json'), JSON.stringify(manifestOf()))
  writeFileSync(join(comp, 'src/index.ts'), "export default { mount(el) { el.style.background = '#ff0000' } }")
  const waiver = {
    ruleId: 'LINT-THEME-001',
    file: 'components/shots/x/src/index.ts',
    line: 1,
    subject: 'alice',
    approver: 'bob',
    expiresAtVersion: '0.0.1'
  }
  assert.ok(has(run29({ root: dir, lintWaivers: [waiver] }), 'G29/PUB-THEME-LITERAL', 'block'))
})

test('GT-G29-PATH 证据路径是仓库相对真实路径（含分组目录），且文件真的存在', () => {
  const dir = join(root, 'out/gates/c-unit/lib-realpath')
  rmSync(dir, { recursive: true, force: true })
  const comp = join(dir, 'components/layouts/bad')
  mkdirSync(join(comp, 'src'), { recursive: true })
  writeFileSync(join(comp, 'manifest.json'), JSON.stringify(manifestOf()))
  const rel = 'components/layouts/bad/src/index.ts'
  writeFileSync(join(dir, rel), "export default { mount(el) { el.style.background = '#ff0000' } }")
  const vs = run29({ root: dir })
  const hit = vs.find((v) => v.ruleId === 'G29/PUB-THEME-LITERAL' && v.status === 'block') as
    { field?: string } | undefined
  assert.ok(hit, JSON.stringify(vs))
  assert.equal(hit!.field, rel + ':1', '证据必须是仓库相对真实路径')
  assert.ok(existsSync(join(dir, rel)), '证据文件必须真的存在')
})

test('GR-G29-WAIVER 用真实路径登记的三要素 waiver 能命中（--lint-waivers 通道可用）', () => {
  const dir = join(root, 'out/gates/c-unit/lib-realpath2')
  rmSync(dir, { recursive: true, force: true })
  const comp = join(dir, 'components/layouts/bad')
  mkdirSync(join(comp, 'src'), { recursive: true })
  writeFileSync(join(comp, 'manifest.json'), JSON.stringify(manifestOf()))
  const rel = 'components/layouts/bad/src/index.ts'
  writeFileSync(join(dir, rel), "export default { mount(el) { el.style.background = '#ff0000' } }")
  const waiver = {
    ruleId: 'LINT-THEME-001',
    file: rel,
    line: 1,
    subject: 'alice',
    approver: 'bob',
    expiresAtVersion: '9.9.9'
  }
  const waived = run29({ root: dir, lintWaivers: [waiver] })
  assert.ok(!has(waived, 'G29/PUB-THEME-LITERAL', 'block'), JSON.stringify(waived))
  assert.ok(has(waived, 'G29/PUB-OK', 'pass'), JSON.stringify(waived))
})

test('UT-G29-PATHS 真实库：collectLibrarySources 的每条路径都存在（机械核对）', async () => {
  const { collectLibrarySources } = await import('../../../packages/engine/gates/src/publish/theme-isolation.ts')
  const sources = collectLibrarySources(root)
  assert.ok(sources.length >= 10, 'should scan the 10 library components')
  const missing = sources.filter((s) => !existsSync(join(root, s.file))).map((s) => s.file)
  assert.deepEqual(missing, [], '每个证据路径都必须指向真实文件')
})
test('GT-G29-08 组件里写 stroke-width 数值字面量 → PUB-THEME-LITERAL block', () => {
  const dir = join(root, 'out/gates/c-unit/lib-stroke-width')
  rmSync(dir, { recursive: true, force: true })
  const comp = join(dir, 'components/shots/x')
  mkdirSync(join(comp, 'src'), { recursive: true })
  writeFileSync(join(comp, 'manifest.json'), JSON.stringify(manifestOf()))
  writeFileSync(join(comp, 'src/index.ts'), 'export default { mount(el) { el.style.strokeWidth = 5 } }')
  const vs = run29({ root: dir })
  assert.ok(has(vs, 'G29/PUB-THEME-LITERAL', 'block'), JSON.stringify(vs))
})

test('GR-G29-01 全库干净 → PUB-OK pass', () => {
  const vs = run29({
    publish: { contractTests: JSON.parse(readFileSync(join(root, 'components/registry/contract-tests.json'), 'utf8')) }
  })
  assert.deepEqual(blocks(vs), [], JSON.stringify(vs))
  assert.ok(has(vs, 'G29/PUB-OK', 'pass'))
})

test('G29 用实际部件主题键；缺少已声明颜色时仍阻断', () => {
  const c = mkCase('part-colors', {
    manifest: manifestOf({ themeTokens: { consumes: ['color.success', 'color.warning'], optional: [] } }),
    src: "export default { mount(_, ctx) { ctx.fill('color.success') } }"
  })
  assert.ok(has(run29({ root: c.dir }), 'G29/PUB-OK', 'pass'))
  const tokens = { ...G29_TOKENS }
  delete tokens['color.success']
  const v = run29({ root: c.dir, artifact: { themeResolved: { id: 'dark-grid', tokens } } })
  assert.ok(has(v, 'G29/PUB-THEME-LITERAL', 'block'))
  assert.match(JSON.stringify(v), /LINT-THEME-005 color.success/)
})

test('GT-G29-01 库内字面色值 → PUB-THEME-LITERAL block', () => {
  const dir = join(root, 'out/gates/c-unit/lib-literal')
  rmSync(dir, { recursive: true, force: true })
  const comp = join(dir, 'components/shots/x')
  mkdirSync(join(comp, 'src'), { recursive: true })
  writeFileSync(join(comp, 'manifest.json'), JSON.stringify(manifestOf()))
  writeFileSync(join(comp, 'src/index.ts'), "export default { mount(el) { el.style.background = '#ff0000' } }")
  const vs = run29({ root: dir })
  assert.ok(has(vs, 'G29/PUB-THEME-LITERAL', 'block'), JSON.stringify(vs))
})

test('GN-G29-REPORT 缺运行证据不能放行', () => {
  assert.ok(has(run29({ publish: undefined }), 'G29/PUB-THEME-EVIDENCE', 'needs-evidence'))
})
test('GT-G29-PIXELS 主题变化但目标像素不变', () => {
  const publish = {
    contractTests: JSON.parse(
      readFileSync(join(root, 'components/registry/contract-tests.json'), 'utf8')
    ) as ReturnType<typeof samplePublish>['contractTests']
  }
  for (const side of ['pass', 'fail']) {
    const pixels = fixture('theme-isolation/must-' + side + '/pixels.json')
    for (const run of publish.contractTests[0]!.runs)
      run.pixelDigest = pixels[run.theme === 'dark-grid' ? 0 : 1].repeat(64)
    if (side === 'pass') assert.ok(has(run29({ publish }), 'G29/PUB-OK', 'pass'))
  }
  assert.ok(has(run29({ publish }), 'G29/PUB-THEME-EVIDENCE', 'block'))
})
test('GT-G25-CROSS 对角线与换名重复输入均阻断', () => {
  const c = mkCase('cross', { indexMode: 'good' })
  const selected = (side: string) =>
    sampleRuns().filter((_, i) => fixture('component-publication/must-' + side + '/cells.json').includes(i))
  assert.equal(selected('pass').length, 4)
  for (const runs of [
    selected('fail'),
    sampleRuns().map((r) => ({ ...r, sceneDigest: 'b'.repeat(64) })),
    sampleRuns().map((r) => ({ ...r, contentDigest: 'a'.repeat(64) }))
  ]) {
    const publish = publishAll()
    publish.contractTests[0]!.runs = runs
    assert.ok(has(run25(c, { publish }), 'G25/PUB-CONTRACT-COVERAGE', 'block'))
  }
})

test('GT-G29-04 override 缺 reason → 记录项 warn，不阻断', () => {
  const vs = run29({ project: { id: 'x', theme: { base: 'dark-grid', overrides: { 'color.surface': '#000000' } } } })
  assert.ok(
    vs.some((v) => v.ruleId === 'G29/OVERRIDE-NO-REASON' && v.status === 'warn'),
    JSON.stringify(vs)
  )
  assert.deepEqual(blocks(vs), [])
  assert.ok(has(vs, 'G29/OVERRIDE-RECORDED', 'pass'))
})

test('GN-G29-THEME 没有解析后的主题 → needs-evidence', () => {
  assert.ok(has(run29({ artifact: undefined }), 'G29/PUB-NO-THEME', 'needs-evidence'))
})

test('GT-G25-STALE 同一版本源码变更后 G25 与 G29 拒绝旧报告', () => {
  const c = mkCase('stale-module', { indexMode: 'good' })
  const publish = { ...publishAll(), contractTests: samplePublish(c.dir).contractTests }
  writeFileSync(join(c.comp, 'src/index.ts'), 'export default {mount(){return 42}}')
  assert.ok(has(run25(c, { publish }), 'G25/PUB-CONTRACT-COVERAGE', 'block'))
  assert.ok(has(run29({ root: c.dir, publish }), 'G29/PUB-THEME-EVIDENCE', 'block'))
  for (const run of publish.contractTests[0]!.runs) run.moduleDigest = '0'.repeat(64)
  assert.ok(has(run25(c, { publish }), 'G25/PUB-CONTRACT-COVERAGE', 'needs-evidence'))
})

test('发布时空的或无关的组件构建输入不能证明宿主依赖未被内联', () => {
  const c = mkCase('bundle-proof', { indexMode: 'good' })
  const publish = { ...publishAll(), contractTests: samplePublish(c.dir).contractTests }
  for (const bundleInputs of [{}, { 'shot.x@1.0.0': [] }, { 'shot.other@1.0.0': ['src/index.ts'] }]) {
    const vs = run25(c, { publish: { ...publish, bundleInputs } })
    assert.ok(has(vs, 'G25/PUB-AUDIT-INPUT-MISSING', 'needs-evidence'))
    assert.ok(!has(vs, 'G25/PUB-OK', 'pass'))
  }
})
