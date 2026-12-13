import { fileURLToPath } from 'node:url'
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import {
  checkFieldConsumers,
  checkConsumerTableIntegrity,
  MANIFEST_CONSUMERS
} from '../../../packages/engine/registry/src/consumers.ts'

const root = fileURLToPath(new URL('../../../', import.meta.url))
const open = JSON.parse(readFileSync(root + 'components/shots/open/manifest.json', 'utf8'))

test('GR-G25-01：真实组件的每个字段都有消费方', () => {
  assert.deepEqual(checkFieldConsumers(open), [])
})

test('GT-G25-01：新增字段没有消费方 → PUB-CONSUMER', () => {
  const v = checkFieldConsumers({ ...open, vignetteStrength: 0.4 })
  assert.equal(v.length, 1)
  assert.equal(v[0]!.ruleId, 'G25/PUB-CONSUMER')
  assert.equal(v[0]!.field, 'vignetteStrength')
})

test('GT-G25-01b：嵌套的新字段也要被抓到，不能靠顶层通配', () => {
  const v = checkFieldConsumers({ ...open, acceptance: { ...open.acceptance, glowRadius: 8 } })
  assert.deepEqual(
    v.map((x) => x.field),
    ['acceptance.glowRadius']
  )
})

test('GR-G25-02：身份类字段（modality/granularity/version）被判有消费方', () => {
  const v = checkFieldConsumers(open)
  assert.deepEqual(v, [])
  const ids = MANIFEST_CONSUMERS.filter((e) =>
    ['id', 'version', 'granularity', 'modality', 'manifestVersion'].includes(e.field)
  )
  assert.equal(ids.length, 5)
  for (const e of ids) assert.ok(e.consumers.length > 0, e.field + ' 必须有消费方')
})

test('UT-G25-CONSUMER-TABLE：常量表本身不许有空消费方或重复字段', () => {
  assert.deepEqual(checkConsumerTableIntegrity(), [])
})

test('children=null 与 children 带值两种形态都被覆盖', () => {
  const withChildren = { ...open, children: { allowedGranularity: ['shot'], min: 1, max: 3 } }
  assert.deepEqual(checkFieldConsumers(withChildren), [])
})

test('十八个顶层字段全部在表里（缺一个就 red）', () => {
  const tops = new Set(MANIFEST_CONSUMERS.map((e) => e.field.split('.')[0]!.split('[')[0]!))
  for (const f of [
    'manifestVersion',
    'id',
    'version',
    'granularity',
    'modality',
    'inputs',
    'children',
    'themeTokens',
    'assets',
    'license',
    'timing',
    'randomness',
    'acceptance',
    'capabilities',
    'drawContract',
    'failureHints',
    'layout',
    'slots'
  ]) {
    assert.ok(tops.has(f), 'missing ' + f)
  }
})

/**
 * §14 反自证：消费方字符串必须落到真实规则或符号。
 * 旧实现只查「字段在表里」，于是随便写一个仓库里不存在的字符串也能满足 G25②。
 */
test('GR-G25-CONSUMER-TARGET 真实表的每条消费方都落到真实规则或符号', () => {
  assert.deepEqual(checkConsumerTableIntegrity(root), [])
})

test('GT-G25-CONSUMER-TARGET 幻影消费方（曾经登记过的两条）会被抓到', () => {
  for (const phantom of ['compiler/assetLoader', 'fingerprint.licenseSummary']) {
    const v = checkConsumerTableIntegrity(root, [{ field: 'assets[].kind', consumers: [phantom] }])
    assert.equal(v.length, 1, phantom + ' must be rejected')
    assert.equal(v[0]!.ruleId, 'G25/PUB-CONSUMER-TARGET')
    assert.match(v[0]!.message, new RegExp(phantom.split('/').pop()!.split('.').pop() as string))
  }
})

test('GT-G25-CONSUMER-TARGET-b 未知门禁 / 未知 plan 字段 / 未知 fingerprint 字段都会被拦', () => {
  const cases: Array<[string, RegExp]> = [
    ['G99/FAKE', /not in GATE_IDS/],
    ['plan.nonexistentField', /unknown plan field/],
    ['fingerprint.nonexistentDigest', /unknown fingerprint field/],
    ['G11z/FAKE', /appears nowhere in the repository/]
  ]
  for (const [consumer, why] of cases) {
    const v = checkConsumerTableIntegrity(root, [{ field: 'x', consumers: [consumer] }])
    assert.equal(v.length, 1, consumer)
    assert.match(v[0]!.message, why, consumer)
  }
})

test('GR-G25-CONSUMER-TARGET-c 不带 root 时只做结构检查（G25 运行期结论不变）', () => {
  assert.deepEqual(checkConsumerTableIntegrity(), [])
  assert.deepEqual(checkConsumerTableIntegrity(undefined, [{ field: 'x', consumers: ['nonsense.string'] }]), [])
})

/**
 * 子判据这一层：以前只校验门禁编号，`G25/任意字符串` 也会被接受。
 * 现在必须落到实际发出的 ruleId，或在 UNRESOLVED_GATE_CRITERIA 里如实登记。
 */
test('GT-G25-CONSUMER-TARGET-d 未知子判据 → 拒绝（不再只看门禁编号）', () => {
  const v = checkConsumerTableIntegrity(root, [{ field: 'x', consumers: ['G9/NOT-A-REAL-CRITERION'] }])
  assert.equal(v.length, 1, JSON.stringify(v))
  assert.equal(v[0]!.ruleId, 'G25/PUB-CONSUMER-TARGET')
  assert.match(v[0]!.message, /matches no emitted rule id/)
})

test('GR-G25-CONSUMER-TARGET-e 实际发出的 ruleId（含同族前缀）→ 通过', () => {
  const ok = checkConsumerTableIntegrity(root, [{ field: 'x', consumers: ['G9/REF-EXTERNAL', 'G18/DFR'] }])
  assert.deepEqual(ok, [], JSON.stringify(ok))
})

test('GT-G25-CONSUMER-TARGET-f 已能解析却仍留在登记表 → 判为过期登记', () => {
  const v = checkConsumerTableIntegrity(root, [{ field: 'x', consumers: ['G9/REF-OK'] }], {
    gaps: [{ gate: 'G9', criterion: 'REF-OK', kind: 'missing', why: 'deliberately stale test entry' }]
  })
  assert.ok(
    v.some((x) => /now resolves to an emitted rule id/.test(x.message)),
    JSON.stringify(v)
  )
})

test('GT-G25-CONSUMER-TARGET-g 登记了却没有任何消费方引用 → 判为孤儿登记', () => {
  const v = checkConsumerTableIntegrity(root, [{ field: 'x', consumers: ['G9/REF-EXTERNAL'] }], {
    gaps: [{ gate: 'G9', criterion: 'GHOST-CRITERION', kind: 'missing', why: 'deliberately orphaned entry' }]
  })
  assert.ok(
    v.some((x) => /no consumer references it/.test(x.message)),
    JSON.stringify(v)
  )
})

test('UT-G25-CONSUMER-GAPS 登记表本身：条数、键唯一、理由可读、kind 合法', async () => {
  const { UNRESOLVED_GATE_CRITERIA } = await import('../../../packages/engine/registry/src/consumers.ts')
  const keys = UNRESOLVED_GATE_CRITERIA.map((g) => g.gate + '/' + g.criterion)
  assert.equal(new Set(keys).size, keys.length, 'duplicate registration')
  assert.ok(UNRESOLVED_GATE_CRITERIA.length > 0)
  for (const g of UNRESOLVED_GATE_CRITERIA) {
    assert.ok(['alias', 'aspect', 'missing'].includes(g.kind), g.gate + '/' + g.criterion)
    assert.ok(g.why.trim().length > 10, g.gate + '/' + g.criterion + ' needs a reason')
  }
  const missing = UNRESOLVED_GATE_CRITERIA.filter((g) => g.kind === 'missing').length
  assert.equal(missing, 0, 'missing consumers must be implemented')
})
