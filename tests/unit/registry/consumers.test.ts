import { fileURLToPath } from 'node:url'
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import {
  checkFieldConsumers,
  checkConsumerTableIntegrity,
  MANIFEST_CONSUMERS
} from '../../../packages/registry/src/consumers.ts'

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

test('十六个顶层字段全部在表里（缺一个就 red）', () => {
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
    'failureHints'
  ]) {
    assert.ok(tops.has(f), 'missing ' + f)
  }
})
