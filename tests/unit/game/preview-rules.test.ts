import assert from 'node:assert/strict'
import test from 'node:test'
import { createPreviewRules } from '../../../packages/engine/game/src/preview-rules.ts'
import { createPreviewSession } from '../../../packages/engine/game/src/preview-session.ts'

const crossing = { id: 'first', lineX: 3, target: 'passed', value: true }

test('逐步结算不遗漏积压中未曾呈现的越线，后续重穿不重复采用', () => {
  const rules = createPreviewRules([crossing], ['passed'])
  const session = createPreviewSession(10, 7, 7, (tick, input) => {
    rules.step(tick, input.left ? 0 : [0, 1, 3, 4, 2, 4, 5][tick]!)
  })
  session.resume(0)
  assert.equal(session.pulse(600_000)?.frame, 6)
  assert.deepEqual(rules.state(), { passed: true })
  assert.deepEqual(rules.receipt(), [{ frame: 2, rule: 'first', target: 'passed', value: true }])
})

test('未登记写入拒绝；相反写入使整个时刻保持旧状态且不采用输入', () => {
  assert.throws(() => createPreviewRules([crossing], []), /E_PREVIEW_RULE/)
  const rules = createPreviewRules(
    [crossing, { ...crossing, id: 'deny', value: false }, { ...crossing, id: 'unrelated', target: 'other' }],
    ['passed', 'other']
  )
  const session = createPreviewSession(10, 4, 4, (tick) => rules.step(tick, tick * 3))
  session.resume(0)
  session.input(1, 'right', true)
  assert.throws(() => session.pulse(200_000), /E_PREVIEW_RULE_CONFLICT: passed/)
  assert.deepEqual(rules.receipt(), [])
  assert.deepEqual(rules.state(), {})
  assert.equal(session.receipt().ticksCommitted, 1)
  assert.deepEqual(session.receipt().script, [])
})

test('候选共同读取步前业务状态，领证不会使同一步越线倒补资格', () => {
  const rules = createPreviewRules(
    [
      { id: 'certified', lineX: 3, target: 'passed', value: true, requires: 'permit' },
      { id: 'issue', lineX: 3, target: 'permit', value: true }
    ],
    ['permit', 'passed']
  )
  rules.step(0, 2)
  rules.step(1, 3)
  assert.deepEqual(rules.state(), { permit: true })
  rules.step(2, 2)
  rules.step(3, 3)
  assert.deepEqual(rules.state(), { permit: true, passed: true })
  assert.deepEqual(
    rules.receipt().map(({ frame, rule }) => [frame, rule]),
    [
      [1, 'issue'],
      [3, 'certified']
    ]
  )
})
