import { fileURLToPath } from 'node:url'
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import {
  buildRegistryIndex,
  canonicalJson,
  manifestDigest,
  checkIndexSync
} from '../../../src/engine/registry/src/index-build.ts'

const root = fileURLToPath(new URL('../../../', import.meta.url))
const open = JSON.parse(readFileSync(root + 'src/components/shots/open/manifest.json', 'utf8'))

test('canonicalJson 与键序无关 → digest 稳定', () => {
  const a = { b: 1, a: { d: 2, c: [1, 2] } }
  const b = { a: { c: [1, 2], d: 2 }, b: 1 }
  assert.equal(canonicalJson(a), canonicalJson(b))
  assert.equal(manifestDigest(a), manifestDigest(b))
})

test('buildRegistryIndex：条目按 id 升序，摘要取自 manifest', () => {
  const idx = buildRegistryIndex(root, '2026-12-08T00:00:00.000Z')
  assert.equal(idx.indexVersion, '1.0.0')
  assert.equal(idx.generatedAt, '2026-12-08T00:00:00.000Z')
  const ids = idx.entries.map((e) => e.id)
  assert.deepEqual(ids, [...ids].sort())
  const e = idx.entries.find((x) => x.id === 'shot.open')!
  assert.equal(e.version, '1.0.0')
  assert.equal(e.granularity, 'shot')
  assert.equal(e.modality, 'dom')
  assert.equal(e.manifestDigest, manifestDigest(open))
  assert.deepEqual(e.tokenSummary, ['color.surface', 'color.text'])
  assert.equal(e.assetBytes, 0)
  // G26（许可准入）退役后，许可字段仍由索引摘要消费：source/license/redistributable 三项都在
  assert.deepEqual(e.licenseSummary, { redistributable: true, kinds: ['MIT'], sources: ['self'] })
})

test('checkIndexSync：与磁盘一致 → 0 条', () => {
  const idx = buildRegistryIndex(root, '2026-12-08T00:00:00.000Z')
  assert.deepEqual(checkIndexSync(root, idx), [])
})

test('GT-G25-02：index 里的 digest 与 manifest 不一致 → PUB-INDEX-DIGEST', () => {
  const idx = buildRegistryIndex(root, '2026-12-08T00:00:00.000Z')
  const bad = {
    ...idx,
    entries: idx.entries.map((e) => (e.id === 'shot.open' ? { ...e, manifestDigest: 'f'.repeat(64) } : e))
  }
  const v = checkIndexSync(root, bad)
  assert.deepEqual(
    v.map((x) => [x.ruleId, x.field]),
    [['G25/PUB-INDEX-DIGEST', 'shot.open@1.0.0']]
  )
})

test('GT-G25-02b：index 少一条 / 多一条 → PUB-INDEX-STALE', () => {
  const idx = buildRegistryIndex(root, '2026-12-08T00:00:00.000Z')
  const dropped = { ...idx, entries: idx.entries.filter((e) => e.id !== 'shot.open') }
  assert.deepEqual(
    checkIndexSync(root, dropped).map((x) => x.ruleId),
    ['G25/PUB-INDEX-STALE']
  )
  const extra = { ...idx, entries: [...idx.entries, { ...idx.entries[0]!, id: 'shot.ghost' }] }
  assert.ok(checkIndexSync(root, extra).some((x) => x.ruleId === 'G25/PUB-INDEX-STALE'))
})

test('tokenSummary 漂移也要报（不能只看 digest）', () => {
  const idx = buildRegistryIndex(root, '2026-12-08T00:00:00.000Z')
  const bad = {
    ...idx,
    entries: idx.entries.map((e) => (e.id === 'shot.open' ? { ...e, tokenSummary: ['color.surface'] } : e))
  }
  assert.deepEqual(
    checkIndexSync(root, bad).map((x) => x.ruleId),
    ['G25/PUB-INDEX-SUMMARY']
  )
})

test('listComponents 跳过 .fixture 标记的目录（库尺度审计不含故障夹具）', async () => {
  const { listComponents } = await import('../../../src/engine/registry/src/loader.ts')
  const ids = listComponents(root).map((c) => c.id)
  assert.ok(!ids.includes('rogue'), 'rogue 是 G3b 的故障夹具，必须排除')
})
