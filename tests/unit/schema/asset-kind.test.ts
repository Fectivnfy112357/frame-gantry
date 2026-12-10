import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  ASSET_KINDS,
  ASSET_KIND_SINCE,
  MANIFEST_VERSION,
  assetKindSince,
  inferAssetKind,
  manifestSchema,
  migrateManifestAssets,
  planSchema
} from '@framegantry/schema'
import { readContractSnapshot } from '@framegantry/schema/contracts-io'

const root = fileURLToPath(new URL('../../../', import.meta.url))

const asset = (over: Record<string, unknown> = {}) => ({
  path: 'assets/model.glb',
  sha256: 'a'.repeat(64),
  bytes: 12,
  required: true,
  kind: 'model',
  ...over
})

const manifest = (assets: unknown[], over: Record<string, unknown> = {}) => ({
  manifestVersion: MANIFEST_VERSION,
  id: 'shot.asset',
  version: '1.0.0',
  granularity: 'shot',
  modality: 'three',
  inputs: [],
  children: null,
  themeTokens: { consumes: [], optional: [] },
  assets,
  license: null,
  timing: {},
  randomness: { usesSeed: false },
  acceptance: {},
  capabilities: { requiresWebGL: true, requiresThree: true, requiresPixi: false, perFrameRender: true },
  drawContract: { perFrameRender: true, awaitReady: true, deterministic: true },
  failureHints: {},
  ...over
})

/**
 * §10.3：资产条目增 kind（封闭枚举），清单契约升次版本。
 * 判据：kind 缺失或被封闭枚举拒绝；场景与模型描述必须是独立取值
 * （否则编译器只能靠扩展名猜加载方式）。
 */
test('UT-SCHEMA-KIND-01 ASSET_KINDS 是设计文档的十三个取值（9 原有 + 4 新增）', () => {
  assert.deepEqual([...ASSET_KINDS].sort(), [
    'animation',
    'audio',
    'camera-plan',
    'character',
    'environment',
    'font',
    'model',
    'model-doc',
    'other',
    'palette',
    'scene',
    'texture',
    'timeline'
  ])
})

/**
 * 版本栅栏必须是「按 kind」而不是「一刀切」：四个新 kind 记 1.2.0，
 * 旧九个仍是 1.1.0——否则 1.1.0 清单声明 model 也会被拒（那会把 11 枚
 * 已在库的组件一起判红，等于用新 kind 的名义改旧判据）。
 */
test('UT-SCHEMA-KIND-07 版本栅栏按 kind 取值：新四种 1.2.0，旧九种 1.1.0', () => {
  assert.equal(ASSET_KIND_SINCE, '1.1.0')
  for (const kind of ['character', 'timeline', 'camera-plan', 'palette'] as const) {
    assert.equal(assetKindSince(kind), '1.2.0', kind)
  }
  for (const kind of [
    'model',
    'scene',
    'model-doc',
    'texture',
    'environment',
    'font',
    'animation',
    'audio',
    'other'
  ] as const) {
    assert.equal(assetKindSince(kind), '1.1.0', kind)
  }
})

/** 新 kind 只由作者显式声明：迁移不猜（猜不到就 other，绝不猜成新 kind）。 */
test('UT-SCHEMA-KIND-08 inferAssetKind 永不推断出四个新 kind', () => {
  const NEW = ['character', 'timeline', 'camera-plan', 'palette']
  const samples = ['a.json', 'a.glb', 'a.png', 'a.hdr', 'a.woff2', 'a.mp3', 'a.anim.json', 'a.clip.json']
  const contents = [
    undefined,
    '{}',
    JSON.stringify({ bones: [], slots: [], skins: {} }),
    JSON.stringify({ tracks: [] }),
    JSON.stringify({ rig: {}, target: 'hero' }),
    JSON.stringify({ colors: ['#fff'] })
  ]
  for (const s of samples) {
    for (const c of contents) {
      assert.equal(NEW.includes(inferAssetKind(s, c)), false, s + ' / ' + String(c))
    }
  }
})

test('UT-SCHEMA-KIND-02 合法 kind 通过，缺失与未知 kind 被拒', () => {
  for (const kind of ASSET_KINDS) {
    assert.equal(manifestSchema.safeParse(manifest([asset({ kind })])).success, true, kind)
  }
  assert.equal(manifestSchema.safeParse(manifest([{ ...asset(), kind: undefined }])).success, false)
  assert.equal(manifestSchema.safeParse(manifest([asset({ kind: 'draco' })])).success, false)
  assert.equal(manifestSchema.safeParse(manifest([])).success, true, '空资产列表不受影响')
})

test('UT-SCHEMA-KIND-03 plan.assets 也带 kind（渲染计划消费方）', () => {
  const base = {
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
    seed: 1,
    components: [],
    cuts: [],
    expectedBlack: [],
    frameAttribution: { kind: 'ranges', ranges: [] },
    thresholds: {},
    envRequirement: { requiresWebGL: false, requiresThree: false, requiresPixi: false, browserPathVar: 'none' },
    renderMode: 'standard',
    gates: [],
    encodeSpec: {},
    envDrift: false,
    roundingLog: []
  }
  const ok = planSchema.safeParse({
    ...base,
    assets: [
      {
        logicalPath: 'assets/model.glb',
        sha256: 'a'.repeat(64),
        bytes: 12,
        componentId: 'shot.asset',
        required: true,
        kind: 'model'
      }
    ]
  })
  assert.equal(ok.success, true, JSON.stringify(ok))
  const bad = planSchema.safeParse({
    ...base,
    assets: [
      {
        logicalPath: 'assets/model.glb',
        sha256: 'a'.repeat(64),
        bytes: 12,
        componentId: 'shot.asset',
        required: true,
        kind: 'nope'
      }
    ]
  })
  assert.equal(bad.success, false)
})

test('UT-SCHEMA-KIND-04 旧清单迁移：按扩展名与内容推断一次并写回', () => {
  assert.equal(inferAssetKind('assets/model.glb'), 'model')
  assert.equal(inferAssetKind('assets/model.gltf'), 'model')
  assert.equal(inferAssetKind('assets/albedo.png'), 'texture')
  assert.equal(inferAssetKind('assets/studio.hdr'), 'environment')
  assert.equal(inferAssetKind('assets/body.woff2'), 'font')
  assert.equal(inferAssetKind('assets/walk.glb.anim.json'), 'animation')
  assert.equal(inferAssetKind('assets/voice.mp3'), 'audio')
  // .json 需要内容嗅探：场景文档与模型描述文档不是「其它」
  assert.equal(inferAssetKind('assets/scene.json', JSON.stringify({ terrain: {}, water: {}, sky: {} })), 'scene')
  assert.equal(inferAssetKind('assets/car.json', JSON.stringify({ units: 'm', materials: {}, nodes: [] })), 'model-doc')
  assert.equal(inferAssetKind('assets/blob.json', '{'), 'other')

  const migrated = migrateManifestAssets({
    manifestVersion: '1.0.0',
    assets: [{ path: 'assets/model.glb', sha256: 'a'.repeat(64), bytes: 12, required: true }]
  })
  assert.equal(migrated.manifestVersion, '1.1.0', '单个迁移函数只走一跳；到 1.2.0 由 migrateManifest 继续')
  assert.equal((migrated.assets as Array<{ kind: string }>)[0]!.kind, 'model')
  assert.equal(manifestSchema.safeParse(manifest(migrated.assets as unknown[])).success, true)
})

test('UT-SCHEMA-KIND-05 清单契约快照与版本一致，且记录了新增枚举', () => {
  assert.equal(MANIFEST_VERSION, '1.2.0')
  const snap = readContractSnapshot(root, 'manifest')
  assert.equal(snap.version, MANIFEST_VERSION)
  assert.deepEqual(snap.enums['assets[].kind'], [...ASSET_KINDS].sort())
})

test('UT-SCHEMA-KIND-06 JSON Schema 生成物包含 kind（不能只有 zod 改了）', () => {
  const json = JSON.parse(
    readFileSync(join(root, 'packages/engine/schema/src/json-schema/manifest.schema.json'), 'utf8')
  ) as {
    definitions: {
      manifest: { properties: { assets: { items: { properties: Record<string, unknown>; required?: string[] } } } }
    }
  }
  const assets = json.definitions.manifest.properties.assets
  assert.ok(assets.items.properties.kind, 'generated schema must carry assets[].kind')
  assert.ok((assets.items.required ?? []).includes('kind'))
  assert.deepEqual((assets.items.properties.kind as { enum: string[] }).enum, [...ASSET_KINDS])
})
