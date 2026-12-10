import test from 'node:test'
import assert from 'node:assert/strict'
import { fileURLToPath } from 'node:url'
import {
  MANIFEST_FIELDS,
  MANIFEST_OPTIONAL_FIELDS,
  MANIFEST_VERSION,
  manifestSchema,
  migrateManifest
} from '@framegantry/schema'
import { readContractSnapshot } from '@framegantry/schema/contracts-io'

const root = fileURLToPath(new URL('../../../', import.meta.url))

/** 1.1.0 的最小合法清单（今天 11 枚已入库组件的形态：没有 layout / slots）。 */
const manifest110 = (over: Record<string, unknown> = {}) => ({
  manifestVersion: '1.1.0',
  id: 'shot.legacy',
  version: '1.0.0',
  granularity: 'shot',
  modality: 'dom',
  inputs: [],
  children: null,
  themeTokens: { consumes: [], optional: [] },
  assets: [],
  license: null,
  timing: {},
  randomness: { usesSeed: false },
  acceptance: {},
  capabilities: { requiresWebGL: false, requiresThree: false, requiresPixi: false, perFrameRender: false },
  drawContract: { perFrameRender: false, awaitReady: false, deterministic: true },
  failureHints: {},
  ...over
})

test('UT-SCHEMA-V12-01 manifest 字段集合 16 → 18，新增 layout/slots 都是可选', () => {
  assert.equal(MANIFEST_VERSION, '1.2.0')
  assert.equal(MANIFEST_FIELDS.length, 18)
  assert.equal(new Set(MANIFEST_FIELDS).size, 18)
  assert.deepEqual([...MANIFEST_OPTIONAL_FIELDS].sort(), ['layout', 'slots'])
  for (const f of MANIFEST_OPTIONAL_FIELDS) assert.ok(MANIFEST_FIELDS.includes(f), f)
})

test('UT-SCHEMA-V12-02 没有 layout/slots 的 1.2.0 清单仍合法（缺省不是必填）', () => {
  const m = manifest110({ manifestVersion: '1.2.0' })
  const parsed = manifestSchema.safeParse(m)
  assert.equal(parsed.success, true, parsed.success ? '' : JSON.stringify(parsed.error.issues.slice(0, 3)))
})

test('UT-SCHEMA-V12-03 layout 形态合法才收：三个必填键 + origin 闭集', () => {
  for (const layout of [
    { designWidth: 320, designHeight: 240, origin: 'top-left' },
    { designWidth: 1920, designHeight: 1080, origin: 'center' }
  ]) {
    const ok = manifestSchema.safeParse(manifest110({ manifestVersion: '1.2.0', layout }))
    assert.equal(ok.success, true, JSON.stringify(layout))
  }
  for (const bad of [
    { designWidth: 0, designHeight: 240, origin: 'top-left' },
    { designWidth: 320, designHeight: -1, origin: 'top-left' },
    { designWidth: 320, designHeight: 240, origin: 'bottom-right' },
    { designWidth: 320, designHeight: 240 },
    { designWidth: 320.5, designHeight: 240, origin: 'top-left' }
  ]) {
    const r = manifestSchema.safeParse(manifest110({ manifestVersion: '1.2.0', layout: bad }))
    assert.equal(r.success, false, JSON.stringify(bad))
  }
})

test('UT-SCHEMA-V12-04 slots 形态合法才收：name/accepts/required，accepts 是粒度闭集', () => {
  const good = [{ name: 'hero', accepts: ['shot', 'segment'], required: true }]
  const ok = manifestSchema.safeParse(manifest110({ manifestVersion: '1.2.0', slots: good }))
  assert.equal(ok.success, true, ok.success ? '' : JSON.stringify(ok.error.issues.slice(0, 3)))
  for (const bad of [
    [{ name: '', accepts: ['shot'], required: true }],
    [{ name: 'hero', accepts: [], required: true }],
    [{ name: 'hero', accepts: ['pixel'], required: true }],
    [{ name: 'hero', accepts: ['shot'] }],
    [{ name: 'hero', accepts: ['shot'], required: true, children: [] }]
  ]) {
    const r = manifestSchema.safeParse(manifest110({ manifestVersion: '1.2.0', slots: bad }))
    assert.equal(r.success, false, JSON.stringify(bad))
  }
})

test('CT-SCHEMA-V12-01 1.1.0 → 1.2.0 迁移：缺 layout 补 320x240，缺 slots 补空集，两条 warn', () => {
  const out = migrateManifest(manifest110())
  assert.equal(out.manifest.manifestVersion, '1.2.0')
  assert.deepEqual(out.manifest.layout, { designWidth: 320, designHeight: 240, origin: 'top-left' })
  assert.deepEqual(out.manifest.slots, [])
  assert.equal(out.warnings.length, 2)
  assert.match(out.warnings.join(' '), /layout/)
  assert.match(out.warnings.join(' '), /slots/)
  const parsed = manifestSchema.safeParse(out.manifest)
  assert.equal(parsed.success, true, parsed.success ? '' : JSON.stringify(parsed.error.issues.slice(0, 3)))
})

test('CT-SCHEMA-V12-02 已是 1.2.0 且字段齐全时迁移不补、不 warn（幂等）', () => {
  const full = manifest110({
    manifestVersion: '1.2.0',
    layout: { designWidth: 640, designHeight: 360, origin: 'center' },
    slots: [{ name: 'hero', accepts: ['shot'], required: false }]
  })
  const out = migrateManifest(full)
  assert.deepEqual(out.warnings, [])
  assert.deepEqual(out.manifest.layout, { designWidth: 640, designHeight: 360, origin: 'center' })
  assert.deepEqual(out.manifest.slots, [{ name: 'hero', accepts: ['shot'], required: false }])
})

test('GT-SCHEMA-V12-01 反例：迁移不猜值——1.1.0 上写坏的 layout 必须仍被 schema 拒绝', () => {
  const out = migrateManifest(manifest110({ layout: { designWidth: -5 } }))
  assert.equal((out.manifest.layout as { designWidth: number }).designWidth, -5, '迁移不得改写已存在的 layout')
  assert.equal(manifestSchema.safeParse(out.manifest).success, false)
  assert.ok(
    out.warnings.some((w) => /layout/.test(w)),
    '写坏的值也要留 warn'
  )
})

test('GT-SCHEMA-V12-02 反例：1.0.0 → 1.2.0 两跳都跑，kind 与 layout 一起补齐', () => {
  const out = migrateManifest(
    manifest110({
      manifestVersion: '1.0.0',
      assets: [{ path: 'assets/a.glb', sha256: 'a'.repeat(64), bytes: 1, required: true }]
    })
  )
  const assets = out.manifest.assets as Array<{ kind?: string }>
  assert.equal(assets[0]?.kind, 'model')
  assert.deepEqual(out.migrations, ['1.0.0->1.1.0', '1.1.0->1.2.0'])
  assert.equal(manifestSchema.safeParse(out.manifest).success, true)
})

test('UT-SCHEMA-V12-05 冻结快照与版本一致，且记了新增两个字段', () => {
  const snap = readContractSnapshot(root, 'manifest')
  assert.equal(snap.version, MANIFEST_VERSION)
  assert.ok(snap.fields.includes('layout'))
  assert.ok(snap.fields.includes('slots'))
  assert.equal(snap.fields.length, 18)
})
