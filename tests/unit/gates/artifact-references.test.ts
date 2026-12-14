import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { referenceClosureGate } from '@framegantry/gates/pre/reference-closure'
import { DEFAULT_THRESHOLDS } from '@framegantry/schema'

const root = fileURLToPath(new URL('../../../', import.meta.url))
const baseOut = join(root, 'out/gates/reference-closure-unit')

interface Case {
  name: string
  html: string
  ownerBundle?: string
  otherBundle?: string
  required?: boolean
  assets?: Array<{ componentId: string; logicalPath: string; required: boolean }>
}

function setup(c: Case) {
  const dir = join(baseOut, c.name)
  rmSync(dir, { recursive: true, force: true })
  mkdirSync(join(dir, 'components'), { recursive: true })
  writeFileSync(join(dir, 'index.html'), c.html)
  const assets = c.assets ?? [{ componentId: 'shot.a', logicalPath: 'assets/x.glb', required: c.required ?? true }]
  const closure = []
  if (c.ownerBundle !== undefined) {
    writeFileSync(join(dir, 'components/shot.a@1.0.0.js'), c.ownerBundle)
    closure.push({ id: 'shot.a', version: '1.0.0', moduleDigest: 'd', bundleFile: 'components/shot.a@1.0.0.js' })
  }
  if (c.otherBundle !== undefined) {
    writeFileSync(join(dir, 'components/shot.b@1.0.0.js'), c.otherBundle)
    closure.push({ id: 'shot.b', version: '1.0.0', moduleDigest: 'd', bundleFile: 'components/shot.b@1.0.0.js' })
  }
  const plan = {
    planVersion: '0.2.0',
    sdkVersion: '0.1.0',
    fps: 24,
    compositionId: 'x',
    compositionWidth: 320,
    compositionHeight: 240,
    outputWidth: 320,
    outputHeight: 240,
    reproStrategy: 'none',
    durationFrames: 24,
    seed: 7,
    components: [{ id: 'shot.a', version: '1.0.0', startFrame: 0, endFrame: 24, parent: null, instancePath: 'a' }],
    cuts: [],
    expectedBlack: [],
    frameAttribution: { kind: 'ranges', ranges: [] },
    thresholds: DEFAULT_THRESHOLDS,
    assets: assets.map((a, i) => ({
      ...a,
      sha256: String(i + 1).repeat(64),
      bytes: 1,
      kind: 'model'
    })),
    envRequirement: { requiresWebGL: true, requiresThree: true, requiresPixi: false, browserPathVar: 'none' },
    renderMode: 'standard',
    gates: ['G9'],
    encodeSpec: {},
    envDrift: false,
    roundingLog: []
  }
  const ctx = {
    stage: 'A',
    plan,
    project: { id: 'x', theme: { base: 'dark-grid' } },
    manifestSet: new Map(),
    artifact: { componentClosure: closure },
    root,
    workDir: dir,
    overrides: { forced: [], waivers: [], envDrift: false }
  } as never
  return referenceClosureGate.run(ctx) as Array<{ ruleId: string; status: string; objectId: string; evidence?: string }>
}

const mapLine = 'window.__renderSdkAssets["shot.a#assets/x.glb"] = "./assets/shot.a/assets/x.glb";'
const preload = '<link rel="preload" href="./assets/shot.a/assets/x.glb" as="fetch" crossorigin>'
const html = (opts: { map?: boolean; preload?: boolean } = {}) =>
  '<!doctype html><html><head>' +
  (opts.preload === false ? '' : preload) +
  '</head><body><main data-composition-id="x"></main><script>' +
  (opts.map === false ? '' : mapLine) +
  '</script></body></html>'

/**
 * /required 资产「被引用」必须由门禁自己扫**该资产所属组件**的产物证明。
 * 编译器发的预取条目只作第二条件；别人的字符串不能替它作证。
 */
test('GT-G9-OWNER-01 GT-G09-04 required 资产不出现在所属组件产物 → 阻断', () => {
  const vs = setup({ name: 'owner-missing', html: html(), ownerBundle: 'export default { mount() {} }' })
  const hit = vs.find((v) => v.ruleId === 'G9/REF-DECLARED-UNUSED')
  assert.ok(hit, JSON.stringify(vs))
  assert.equal(hit?.status, 'block')
  assert.match(String(hit?.evidence), /components\/shot\.a@1\.0\.0\.js/)
})

test('GT-G9-OWNER-02 逻辑路径只出现在**别的**组件产物里 → 仍然阻断（归属）', () => {
  const vs = setup({
    name: 'owner-cross',
    html: html(),
    ownerBundle: 'export default { mount() {} }',
    otherBundle: "const p = 'assets/x.glb'; export default { mount() {} }"
  })
  assert.ok(
    vs.some((v) => v.ruleId === 'G9/REF-DECLARED-UNUSED' && v.status === 'block'),
    JSON.stringify(vs)
  )
})

test('GR-G9-OWNER-03 required 资产出现在所属组件产物 + 预取 + 映射 → 通过', () => {
  const vs = setup({
    name: 'owner-ok',
    html: html(),
    ownerBundle: "export default { mount(el, o) { o.asset('assets/x.glb') } }"
  })
  assert.deepEqual(
    vs.filter((v) => v.status === 'block').map((v) => v.ruleId),
    [],
    JSON.stringify(vs)
  )
  assert.ok(vs.some((v) => v.ruleId === 'G9/REF-OK'))
})

test('GT-G9-PRELOAD-01 required 资产没有预取条目 → 阻断', () => {
  const vs = setup({
    name: 'preload-missing',
    html: html({ preload: false }),
    ownerBundle: "export default { mount(el, o) { o.asset('assets/x.glb') } }"
  })
  assert.ok(
    vs.some((v) => v.ruleId === 'G9/REF-PRELOAD-MISSING' && v.status === 'block'),
    JSON.stringify(vs)
  )
})

test('GT-G9-MAP-01 映射里出现计划未声明的键 → 阻断（双向比对）', () => {
  const extra = 'window.__renderSdkAssets["shot.a#assets/ghost.png"] = "./assets/shot.a/assets/ghost.png";'
  const vs = setup({
    name: 'map-extra',
    html: html().replace('</script></body>', extra + '</script></body>'),
    ownerBundle: "export default { mount(el, o) { o.asset('assets/x.glb') } }"
  })
  const hit = vs.find((v) => v.ruleId === 'G9/REF-MAP-UNDECLARED')
  assert.ok(hit, JSON.stringify(vs))
  assert.equal(hit?.objectId, 'shot.a#assets/ghost.png')
})

test('GT-G9-MAP-02 required 资产不在映射里 → 阻断', () => {
  const vs = setup({
    name: 'map-missing',
    html: html({ map: false }),
    ownerBundle: "export default { mount(el, o) { o.asset('assets/x.glb') } }"
  })
  assert.ok(
    vs.some((v) => v.ruleId === 'G9/REF-MAP-MISSING' && v.status === 'block'),
    JSON.stringify(vs)
  )
})

test('GR-G9-MAP-03 非 required 资产不必预取，但出现在映射里就合法', () => {
  const vs = setup({
    name: 'map-optional',
    html: html({ preload: false }),
    ownerBundle: 'export default { mount() {} }',
    required: false
  })
  assert.deepEqual(
    vs.filter((v) => v.status === 'block').map((v) => v.ruleId),
    [],
    JSON.stringify(vs)
  )
})

test('非法转义单独定位到映射行，已有合法映射仍然可读', () => {
  const invalid = 'window.__renderSdkAssets["shot.a#bad"] = "\\q";'
  const vs = setup({
    name: 'bad-map-escape',
    html: html().replace(mapLine, mapLine + '\n' + invalid),
    ownerBundle: "o.asset('assets/x.glb')"
  })
  assert.equal(vs.find((v) => v.ruleId === 'G9/REF-MAP-INVALID')?.evidence, 'index.html:2')
  assert.ok(!vs.some((v) => v.ruleId === 'G9/REF-MAP-MISSING'))
})
