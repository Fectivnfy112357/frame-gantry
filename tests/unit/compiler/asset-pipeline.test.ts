import test from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { mkdirSync, readFileSync, rmSync, writeFileSync, existsSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  READY_AGGREGATION_SOURCE,
  assetMapOf,
  compilePlan,
  copyAssets,
  planAssets,
  readExposurePage,
  readyAggregateForTest,
  renderHostHtml,
  requiredAssetUrls
} from '@framegantry/compiler'
import type { RenderPlan } from '@framegantry/schema'

const root = fileURLToPath(new URL('../../../', import.meta.url))
const sha256 = (s: string) => createHash('sha256').update(s).digest('hex')

const planOf = (assets: RenderPlan['assets']): RenderPlan =>
  ({
    planVersion: '0.2.0',
    sdkVersion: '0.1.1',
    fps: 24,
    compositionId: 'asset-test',
    compositionWidth: 320,
    compositionHeight: 240,
    outputWidth: 320,
    outputHeight: 240,
    reproStrategy: 'none',
    durationFrames: 24,
    seed: 3,
    components: [
      {
        id: 'shot.assets',
        version: '1.0.0',
        granularity: 'shot',
        modality: 'dom',
        startFrame: 0,
        endFrame: 24,
        parent: null,
        instancePath: '/',
        instanceSeed: 1,
        themeTokensUsed: [],
        manifestDigest: '',
        moduleDigest: '',
        acceptance: {},
        capabilities: { requiresWebGL: false, requiresThree: false, requiresPixi: false, perFrameRender: false },
        drawContract: { perFrameRender: false, awaitReady: true, deterministic: true }
      }
    ],
    cuts: [],
    expectedBlack: [],
    frameAttribution: { kind: 'ranges', ranges: [] },
    thresholds: {},
    assets,
    envRequirement: { requiresWebGL: false, requiresThree: false, requiresPixi: false, browserPathVar: 'none' },
    renderMode: 'standard',
    gates: [],
    encodeSpec: {},
    envDrift: false,
    roundingLog: []
  }) as unknown as RenderPlan

function makeComponent(name: string, files: Record<string, string>) {
  const dir = join(root, 'out/tests/assets', name)
  rmSync(dir, { recursive: true, force: true })
  for (const [rel, content] of Object.entries(files)) {
    const abs = join(dir, rel)
    mkdirSync(join(abs, '..'), { recursive: true })
    writeFileSync(abs, content)
  }
  mkdirSync(join(dir, 'src'), { recursive: true })
  writeFileSync(join(dir, 'src/index.ts'), 'export default { mount() {} }')
  return dir
}

const assetEntry = (path: string, content: string, over: Record<string, unknown> = {}) => ({
  logicalPath: path,
  sha256: sha256(content),
  bytes: Buffer.byteLength(content),
  componentId: 'shot.assets',
  required: true,
  kind: 'model' as const,
  ...over
})

/**
 * 资产落盘与寻址。
 * 判据：保留子目录、内容寻址去重、缺资产/哈希不符/尺寸不符在渲染前 Refuse（不静默降级）。
 */
test('UT-ASSET-01 声明的资产缺失 → RefuseError（不是渲染期 404）', () => {
  const dir = makeComponent('missing', {})
  const plan = planOf([assetEntry('assets/model.glb', 'ABC')])
  assert.throws(
    () => planAssets(plan, { 'shot.assets': dir }),
    (err: Error & { reason?: string }) => err.reason === 'E_ASSET_MISSING'
  )
})

test('UT-ASSET-02 哈希不符 / 尺寸不符 → RefuseError', () => {
  const dir = makeComponent('digest', { 'assets/model.glb': 'ABC' })
  assert.throws(
    () => planAssets(planOf([assetEntry('assets/model.glb', 'XYZ')]), { 'shot.assets': dir }),
    (err: Error & { reason?: string }) => err.reason === 'E_ASSET_DIGEST'
  )
  assert.throws(
    () => planAssets(planOf([assetEntry('assets/model.glb', 'ABC', { bytes: 999 })]), { 'shot.assets': dir }),
    (err: Error & { reason?: string }) => err.reason === 'E_ASSET_BYTES'
  )
})

test('UT-ASSET-03 保留子目录 + 内容寻址去重：同一 sha256 只落一份，引用拿到同一 URL', () => {
  const dir = makeComponent('dedupe', {
    'assets/sub/deep/model.glb': 'SAME',
    'assets/poster.png': 'SAME'
  })
  const workDir = join(root, 'out/tests/assets/dedupe-work')
  rmSync(workDir, { recursive: true, force: true })
  mkdirSync(workDir, { recursive: true })
  const planned = planAssets(
    planOf([
      assetEntry('assets/sub/deep/model.glb', 'SAME'),
      // 这张图是 texture，不是 model：kind 与扩展名必须自洽（支持表）
      assetEntry('assets/poster.png', 'SAME', { kind: 'texture' })
    ]),
    { 'shot.assets': dir }
  )
  assert.equal(planned[0]!.url, './assets/shot.assets/assets/sub/deep/model.glb', '子目录必须原样保留')
  const files = copyAssets(workDir, planned)
  assert.equal(files.length, 1, '同一 sha256 只落一份')
  assert.equal(planned[1]!.url, planned[0]!.url, '第二个引用拿到同一 URL')
  assert.ok(existsSync(join(workDir, 'assets/shot.assets/assets/sub/deep/model.glb')))
})

test('UT-ASSET-04 assetMap 是逐键可读的静态映射；preload 只覆盖 required', () => {
  const dir = makeComponent('map', { 'assets/model.glb': 'M', 'assets/opt.png': 'O' })
  const planned = planAssets(
    planOf([
      assetEntry('assets/model.glb', 'M'),
      assetEntry('assets/opt.png', 'O', { required: false, kind: 'texture' })
    ]),
    { 'shot.assets': dir }
  )
  const map = assetMapOf(planned)
  assert.deepEqual(Object.keys(map), ['shot.assets#assets/model.glb', 'shot.assets#assets/opt.png'])
  assert.deepEqual(requiredAssetUrls(planned), ['./assets/shot.assets/assets/model.glb'])

  const html = renderHostHtml({
    plan: planOf([]),
    instances: [
      {
        instancePath: '/',
        componentId: 'shot.assets',
        globalName: '__rc_0',
        startFrame: 0,
        endFrame: 24,
        instanceSeed: 1,
        slots: {},
        allowedTokens: [],
        layer: 3
      }
    ],
    scriptFiles: ['./components/a.js'],
    extraCss: '',
    assetMap: map,
    preloadAssets: requiredAssetUrls(planned)
  })
  assert.ok(
    html.includes('<link rel="preload" href="./assets/shot.assets/assets/model.glb"'),
    'required 资产要有 preload'
  )
  assert.ok(!html.includes('preload" href="./assets/shot.assets/assets/opt.png"'), '非 required 不进预取')
  assert.ok(
    html.includes('window.__renderSdkAssets["shot.assets#assets/model.glb"] = "./assets/shot.assets/assets/model.glb";')
  )
  assert.ok(/'cid':"shot.assets"|"cid":"shot.assets"/.test(html), '实例表要带组件 id（ctx.asset 的命名空间）')
})

test('UT-ASSET-05 __ready 聚合：mount 与资产加载全成功才 ok；任一失败一次报全', async () => {
  const readyAggregate = readyAggregateForTest()
  const okResult = await readyAggregate([Promise.resolve(1)], [Promise.resolve(2)])
  assert.deepEqual(okResult, { ok: true, failures: [], causes: [] })

  const mountFail = await readyAggregate([Promise.reject(new Error('mount failed: shot.x: boom'))], [])
  assert.equal(mountFail.ok, false)
  assert.match(mountFail.failures.join('|'), /shot\.x: boom/)

  // 资产加载：mount 落定后才取（组件在 mount 里发起加载）
  const lazyFail = await readyAggregate([Promise.resolve()], () => [
    Promise.resolve(),
    Promise.reject(new Error('model load failed: ./assets/x.glb: 404'))
  ])
  assert.equal(lazyFail.ok, false)
  assert.match(lazyFail.failures.join('|'), /x\.glb: 404/)
  assert.equal(READY_AGGREGATION_SOURCE.includes('Promise.allSettled'), true)
})

test('UT-ASSET-06 compilePlan 落盘资产、写实际清单，并把映射与预取写进入口 HTML', async () => {
  const dir = makeComponent('compile', { 'assets/model.glb': 'MODEL' })
  const outDir = join(root, 'out/tests/assets/compile-work')
  rmSync(outDir, { recursive: true, force: true })
  mkdirSync(outDir, { recursive: true })
  const plan = planOf([assetEntry('assets/model.glb', 'MODEL')])
  const manifests = new Map([
    [
      'shot.assets@1.0.0',
      {
        manifestVersion: '1.2.0',
        id: 'shot.assets',
        version: '1.0.0',
        granularity: 'shot',
        modality: 'dom',
        inputs: [],
        children: null,
        themeTokens: { consumes: [], optional: [] },
        assets: [{ path: 'assets/model.glb', sha256: sha256('MODEL'), bytes: 5, required: true, kind: 'model' }],
        license: null,
        timing: {},
        randomness: { usesSeed: false },
        acceptance: {},
        capabilities: { requiresWebGL: false, requiresThree: false, requiresPixi: false, perFrameRender: false },
        drawContract: { perFrameRender: false, awaitReady: true, deterministic: true },
        failureHints: {}
      }
    ]
  ]) as never
  const artifact = await compilePlan(
    plan,
    [
      { id: 'shot.assets', version: '1.0.0', instancePath: '/', parent: null, startFrame: 0, endFrame: 24, slots: {} }
    ] as never,
    manifests,
    {
      outDir,
      repoRoot: root,
      assembly: { version: 'qpa/1.1.0', digest: 'a'.repeat(64), roots: [], stages: {}, atoms: [] },
      componentDirs: new Map([['shot.assets', dir]]),
      theme: { id: 't', tokens: {} },
      themeId: 't'
    }
  )
  assert.equal(artifact.assetFiles.length, 1)
  assert.equal(artifact.assetFiles[0]!.diskPath, join(outDir, 'assets/shot.assets/assets/model.glb'))
  assert.equal(readFileSync(artifact.assetFiles[0]!.diskPath, 'utf8'), 'MODEL')
  const html = readFileSync(artifact.entry, 'utf8')
  assert.ok(html.includes('__renderSdkAssets["shot.assets#assets/model.glb"]'))
  assert.ok(html.includes('rel="preload" href="./assets/shot.assets/assets/model.glb"'))
  assert.ok(html.includes('readyAggregate(mounts'), '首帧必须等 __ready 落定')
  assert.ok(html.includes('E_ASSET_UNDECLARED'), '未声明的取用必须显式报错')

  // Generic compilePlan may have an integer table but no authored curve source.
  const integer = {
    frame: 0,
    cutResetFrame: null,
    shot: 0,
    binds: 'speed' as const,
    source: 'speed',
    value: 1,
    x: 0.5,
    trailLength: 0.5,
    trailOpacity: 0.55,
    roughnessDelta: -0.15,
    materialEmissive: 0.5
  }
  for (const [name, table, supportsFraction] of [
    ['none', undefined, true],
    ['empty', {}, true],
    ['empty-owner', { '/': {} }, true],
    ['integer-only', { '/': { 0: integer } }, false]
  ] as const) {
    const generic = await compilePlan(
      structuredClone(plan),
      [
        { id: 'shot.assets', version: '1.0.0', instancePath: '/', parent: null, startFrame: 0, endFrame: 24, slots: {} }
      ] as never,
      manifests,
      {
        outDir: join(outDir, name),
        repoRoot: root,
        assembly: { version: 'qpa/1.1.0', digest: 'a'.repeat(64), roots: [], stages: {}, atoms: [] },
        componentDirs: new Map([['shot.assets', dir]]),
        theme: { id: 't', tokens: {} },
        themeId: 't',
        subframe: true,
        ...(table ? { responseTrack: table } : {})
      }
    )
    const sealed = readExposurePage(generic, 0)!
    assert.match(sealed, /f = 0; verifyExposure = true;/)
    assert.doesNotMatch(sealed, /exactResponse|FG_EXPOSURE_RESPONSE/)
    if (supportsFraction) {
      assert.doesNotMatch(sealed, /"rsp":/)
      assert.match(readExposurePage(generic, 0.5)!, /f = 0\.5; verifyExposure = true;/)
    } else {
      assert.match(sealed, /"rsp":\{"0":\{"frame":0/)
      assert.throws(() => readExposurePage(generic, 0.5), /integer response table cannot represent/)
    }
  }
})

test('UT-ASSET-07 缺资产的工程在编译期就失败（不会走到渲染）', async () => {
  const dir = makeComponent('compile-missing', {})
  const outDir = join(root, 'out/tests/assets/compile-missing-work')
  rmSync(outDir, { recursive: true, force: true })
  mkdirSync(outDir, { recursive: true })
  await assert.rejects(
    compilePlan(
      planOf([assetEntry('assets/model.glb', 'NOPE')]),
      [
        { id: 'shot.assets', version: '1.0.0', instancePath: '/', parent: null, startFrame: 0, endFrame: 24, slots: {} }
      ] as never,
      new Map() as never,
      {
        outDir,
        repoRoot: root,
        assembly: { version: 'qpa/1.1.0', digest: 'a'.repeat(64), roots: [], stages: {}, atoms: [] },
        componentDirs: new Map([['shot.assets', dir]]),
        theme: { id: 't', tokens: {} },
        themeId: 't'
      }
    ),
    (err: Error & { reason?: string }) => err.reason === 'E_ASSET_MISSING'
  )
})
