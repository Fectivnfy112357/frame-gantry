import test from 'node:test'
import assert from 'node:assert/strict'
import { fileURLToPath } from 'node:url'
import { MANIFEST_FIELDS, MANIFEST_OPTIONAL_FIELDS, MANIFEST_VERSION, manifestSchema } from '@framegantry/schema'
import { readContractSnapshot } from '@framegantry/schema/contracts-io'

const root = fileURLToPath(new URL('../../../', import.meta.url))

const exampleManifest = (over: Record<string, unknown> = {}) => ({
  manifestVersion: MANIFEST_VERSION,
  id: 'shot.example',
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
  const m = exampleManifest({ manifestVersion: '1.2.0' })
  const parsed = manifestSchema.safeParse(m)
  assert.equal(parsed.success, true, parsed.success ? '' : JSON.stringify(parsed.error.issues.slice(0, 3)))
})

test('UT-SCHEMA-V12-03 layout 形态合法才收：三个必填键 + origin 闭集', () => {
  for (const layout of [
    { designWidth: 320, designHeight: 240, origin: 'top-left' },
    { designWidth: 1920, designHeight: 1080, origin: 'center' }
  ]) {
    const ok = manifestSchema.safeParse(exampleManifest({ manifestVersion: '1.2.0', layout }))
    assert.equal(ok.success, true, JSON.stringify(layout))
  }
  for (const bad of [
    { designWidth: 0, designHeight: 240, origin: 'top-left' },
    { designWidth: 320, designHeight: -1, origin: 'top-left' },
    { designWidth: 320, designHeight: 240, origin: 'bottom-right' },
    { designWidth: 320, designHeight: 240 },
    { designWidth: 320.5, designHeight: 240, origin: 'top-left' }
  ]) {
    const r = manifestSchema.safeParse(exampleManifest({ manifestVersion: '1.2.0', layout: bad }))
    assert.equal(r.success, false, JSON.stringify(bad))
  }
})

test('UT-SCHEMA-V12-04 slots 形态合法才收：name/accepts/required，accepts 是粒度闭集', () => {
  const good = [{ name: 'hero', accepts: ['shot', 'segment'], required: true }]
  const ok = manifestSchema.safeParse(exampleManifest({ manifestVersion: '1.2.0', slots: good }))
  assert.equal(ok.success, true, ok.success ? '' : JSON.stringify(ok.error.issues.slice(0, 3)))
  for (const bad of [
    [{ name: '', accepts: ['shot'], required: true }],
    [{ name: 'hero', accepts: [], required: true }],
    [{ name: 'hero', accepts: ['pixel'], required: true }],
    [{ name: 'hero', accepts: ['shot'] }],
    [{ name: 'hero', accepts: ['shot'], required: true, children: [] }]
  ]) {
    const r = manifestSchema.safeParse(exampleManifest({ manifestVersion: '1.2.0', slots: bad }))
    assert.equal(r.success, false, JSON.stringify(bad))
  }
})

test('清单只接纳当前版本，不推断缺失的资产类别', () => {
  for (const manifestVersion of ['1.0.0', '1.1.0', '1.3.0'])
    assert.equal(manifestSchema.safeParse(exampleManifest({ manifestVersion })).success, false)
})

test('UT-SCHEMA-V12-05 冻结快照与版本一致，且记了新增两个字段', () => {
  const snap = readContractSnapshot(root, 'manifest')
  assert.equal(snap.version, MANIFEST_VERSION)
  assert.ok(snap.fields.includes('layout'))
  assert.ok(snap.fields.includes('slots'))
  assert.equal(snap.fields.length, 18)
})
