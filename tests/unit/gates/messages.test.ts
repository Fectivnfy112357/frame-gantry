import test from 'node:test'
import assert from 'node:assert/strict'
import { formatGateError, formatValue, assertRemediation, ruleId, RULE_CATEGORIES } from '@framegantry/gates/messages'
import { WARN_RULE_WHITELIST } from '@framegantry/schema'
import type { GateVerdict } from '@framegantry/schema'

const v = (over: Partial<GateVerdict> = {}): GateVerdict => ({
  gateId: 'G6',
  ruleId: 'G6/HOST-ROOT-COUNT',
  status: 'block',
  objectKind: 'project',
  objectId: 'demo-open',
  field: 'index.html[main][data-composition-id]',
  current: '0',
  limit: 'exactly 1',
  remediation: 'emit a single <main data-composition-id> from compiler/src/host-template.ts and recompile',
  evidence: 'out/index.html',
  measuredBy: 'internal@0.1.0',
  stage: 'A',
  semantic: 'F1',
  ...over
})

test('UT-GATE-01 消息模板逐要素齐全（§2.2）', () => {
  const s = formatGateError(v())
  for (const part of [
    '[G6/HOST-ROOT-COUNT]',
    'object=project:demo-open',
    'field=',
    'current=0',
    'limit=exactly 1',
    'remediation=',
    'evidence=',
    'measuredBy='
  ]) {
    assert.ok(s.includes(part), 'missing ' + part + ' in: ' + s)
  }
})

test('UT-GATE-02 current 超 64 字符截断并标注长度；对象值禁止 [object Object]', () => {
  assert.equal(formatValue('x'.repeat(100)), 'x'.repeat(61) + '…(len=100)')
  assert.equal(formatValue('short'), 'short')
  assert.throws(() => formatValue('[object Object]'), /stableStringify/)
})

test('UT-GATE-04 block 必须有可执行 remediation', () => {
  assert.throws(() => assertRemediation(v({ remediation: '' })), /without remediation/)
  assert.throws(() => assertRemediation(v({ remediation: 'please check the file' })), /not actionable/)
  assert.throws(() => assertRemediation(v({ remediation: '检查一下' })), /not actionable/)
  assert.doesNotThrow(() => assertRemediation(v()))
  assert.doesNotThrow(() => assertRemediation(v({ status: 'pass', remediation: undefined })))
})

test('UT-GATE-05 warn 白名单是封闭枚举且每个条目写明理由', () => {
  for (const [id, why] of Object.entries(WARN_RULE_WHITELIST)) {
    const gate = id.split('/')[0] ?? ''
    assert.ok(gate.startsWith('G'), 'ruleId 必须以 gateId 开头: ' + id)
    assert.ok(why.length > 10, '必须写为什么不影响承诺边界: ' + id)
  }
  assert.ok(Object.keys(WARN_RULE_WHITELIST).length >= 10)
})

test('ruleId 构造与类别表是封闭集合', () => {
  assert.equal(ruleId('G6', 'HOST', 'ROOT-COUNT'), 'G6/HOST-ROOT-COUNT')
  assert.ok((RULE_CATEGORIES as ReadonlyArray<string>).includes('HOST'))
})
