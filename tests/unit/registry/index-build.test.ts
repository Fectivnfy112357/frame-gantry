import { fileURLToPath } from 'node:url'
import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  buildRegistryIndex,
  canonicalJson,
  manifestDigest,
  checkIndexSync
} from '../../../packages/engine/registry/src/index-build.ts'
import { findComponentDir, listComponents } from '../../../packages/engine/registry/src/loader.ts'

const root = fileURLToPath(new URL('../../../', import.meta.url))
const open = JSON.parse(readFileSync(root + 'components/shots/open/manifest.json', 'utf8'))

/** 门禁夹具组件：只住在测试根（tests/fixtures/components），不是库成员。 */
const FIXTURE_COMPONENTS = [
  { id: 'shot.barrel', short: 'barrel', rel: 'tests/fixtures/components/shots/barrel' },
  { id: 'shot.stallframe', short: 'stallframe', rel: 'tests/fixtures/components/shots/stallframe' },
  { id: 'shot.rogue', short: 'rogue', rel: 'tests/fixtures/components/shots/rogue' },
  { id: 'effect.rawprobe', short: 'rawprobe', rel: 'tests/fixtures/components/effects/rawprobe' }
] as const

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

test('UT-REGISTRY-MULTIROOT-01 解析：生产根与测试根都按 id 找到组件', () => {
  assert.equal(findComponentDir(root, 'shot.open'), join(root, 'components/shots/open'))
  for (const f of FIXTURE_COMPONENTS) {
    assert.equal(findComponentDir(root, f.id), join(root, f.rel), f.id + ' 应解析到测试根')
  }
})

test('UT-REGISTRY-MULTIROOT-02 索引：生产 registry 索引不含测试根夹具', () => {
  const listed = listComponents(root).map((c) => c.id)
  const entryIds = buildRegistryIndex(root, '2026-12-08T00:00:00.000Z').entries.map((e) => e.id)
  const committed = JSON.parse(readFileSync(root + 'components/registry/index.json', 'utf8')) as {
    entries: Array<{ id: string }>
  }
  for (const f of FIXTURE_COMPONENTS) {
    assert.ok(!listed.includes(f.short), f.id + ' 不得出现在 listComponents（枚举只扫生产根）')
    assert.ok(!entryIds.includes(f.id), f.id + ' 不得进重建索引')
    assert.ok(!committed.entries.some((e) => e.id === f.id), f.id + ' 不得进提交的索引')
  }
  // 反向兜底：生产组件仍在，排除不是因为索引被搬空
  assert.ok(entryIds.includes('shot.open'), '生产组件必须仍在索引里')
})

test('UT-REGISTRY-MULTIROOT-03 同一 id 生产根优先，测试根独有组件可解析但不进枚举', () => {
  const tmp = mkdtempSync(join(tmpdir(), 'fg-multiroot-'))
  const write = (rel: string, id: string) => {
    mkdirSync(join(tmp, rel), { recursive: true })
    writeFileSync(join(tmp, rel, 'manifest.json'), JSON.stringify({ id }))
  }
  try {
    write('components/shots/dual', 'shot.dual')
    write('tests/fixtures/components/shots/dual', 'shot.dual')
    write('tests/fixtures/components/shots/probe', 'shot.probe')
    assert.equal(
      findComponentDir(tmp, 'shot.dual'),
      join(tmp, 'components/shots/dual'),
      '同名组件在两处都存在时必须取生产根（夹具不得遮蔽库成员）'
    )
    assert.equal(findComponentDir(tmp, 'shot.probe'), join(tmp, 'tests/fixtures/components/shots/probe'))
    assert.deepEqual(
      listComponents(tmp).map((c) => c.id),
      ['dual'],
      '测试根独有的组件不进枚举'
    )
  } finally {
    rmSync(tmp, { recursive: true, force: true })
  }
})

test('UT-REGISTRY-MULTIROOT-04 生产根内带 .fixture 标记的目录仍不参与枚举（纵深防御）', () => {
  const tmp = mkdtempSync(join(tmpdir(), 'fg-multiroot-'))
  const write = (rel: string, id: string) => {
    mkdirSync(join(tmp, rel), { recursive: true })
    writeFileSync(join(tmp, rel, 'manifest.json'), JSON.stringify({ id }))
  }
  try {
    write('components/shots/marked', 'shot.marked')
    writeFileSync(join(tmp, 'components/shots/marked/.fixture'), 'gate input, not a library member')
    write('components/shots/plain', 'shot.plain')
    assert.deepEqual(
      listComponents(tmp).map((c) => c.id),
      ['plain']
    )
  } finally {
    rmSync(tmp, { recursive: true, force: true })
  }
})

test('UT-REGISTRY-LICENSE-01 缺许可时索引仍可重建并保持摘要一致', () => {
  mkdirSync(join(root, 'out'), { recursive: true })
  const dir = mkdtempSync(join(root, 'out/registry-license-'))
  const folder = join(dir, 'components/shots/open')
  try {
    mkdirSync(folder, { recursive: true })
    const source = structuredClone(open)
    delete source.license
    writeFileSync(join(folder, 'manifest.json'), JSON.stringify(source))
    const first = buildRegistryIndex(dir, '2026-12-13T00:00:00Z')
    assert.equal(first.entries.length, 1)
    assert.equal(first.entries[0]?.manifestDigest, manifestDigest(source))
    assert.deepEqual(first.entries[0]?.licenseSummary?.kinds, [])
    assert.deepEqual(buildRegistryIndex(dir, first.generatedAt), first)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})
