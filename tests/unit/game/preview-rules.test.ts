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

test('工件必须完整进入指定区域，缺样本不视为区外，出生在区内不算进入', () => {
  const rule = {
    id: 'inspect',
    enter: { body: 'part', area: { x: 2, y: 0, width: 4, height: 4 } },
    target: 'accepted',
    value: true
  }
  assert.throws(() => createPreviewRules([rule], ['accepted']), /E_PREVIEW_RULE/)
  const rules = createPreviewRules([rule], ['accepted'], ['part'])
  const box = (x: number, y = 1) => ({ part: { x, y, width: 2, height: 2 } })
  rules.step(0, 0, false, box(2))
  rules.step(1, 0, false, box(1))
  rules.step(2, 0, false, box(3, 3))
  assert.deepEqual(rules.receipt(), [])
  assert.throws(() => rules.step(3, 0), /missing or invalid body part/)
  rules.step(3, 0, false, box(4))
  rules.step(4, 0, false, box(5))
  rules.step(5, 0, false, box(4))
  assert.deepEqual(rules.receipt(), [{ frame: 3, rule: 'inspect', target: 'accepted', value: true }])
})

test('换圈清除圈内状态但保留会话记录，跨圈位置跳变和按住的键不触发', () => {
  const rules = createPreviewRules(
    [
      { ...crossing, reset: 'lap' },
      { ...crossing, id: 'global', target: 'history' },
      { id: 'permit', jumpBeforeX: 3, target: 'permit', value: true, reset: 'lap' }
    ],
    ['passed', 'history', 'permit']
  )
  rules.step(0, 0, true)
  rules.step(1, 3, true)
  assert.deepEqual(rules.state(), { passed: true, history: true, permit: true })
  assert.throws(() => rules.step(2, 0, true, {}, 2), /invalid lap/)
  rules.step(2, 0, true, {}, 1)
  assert.deepEqual(rules.state(), { history: true })
  assert.equal(rules.lap(), 1)
  assert.equal(rules.receipt().length, 3)
  rules.step(3, 0, false)
  rules.step(4, 0, true)
  rules.step(5, 3, true)
  assert.deepEqual(rules.state(), { passed: true, history: true, permit: true })
  assert.deepEqual(rules.receipt().slice(3), [
    { frame: 4, rule: 'permit', target: 'permit', value: true, lap: 1 },
    { frame: 5, rule: 'first', target: 'passed', value: true, lap: 1 }
  ])
})

test('物理锁定在步内分段、保留持有者，锁后旧路径的触发不采用', () => {
  const rules = createPreviewRules(
    [
      { id: 'fixture', lineX: 4, target: 'held', value: true, effect: 'lock-motion', reset: 'lap' },
      { id: 'obsolete-path', lineX: 7, target: 'late', value: true }
    ],
    ['held', 'late']
  )
  rules.step(0, 0)
  const split = rules.prepare(1, 10)
  assert.deepEqual(rules.state(), {})
  assert.equal(rules.movement()?.owner, null)
  const sample = (at: number) => {
    const part = split.movement.trajectory.find(({ from, to }) => at >= from && at < to)!
    return part.fromX + (part.toX - part.fromX) * ((at - part.from) / (part.to - part.from))
  }
  assert.ok(Math.abs(sample(0.3) - 3) < 1e-12)
  assert.deepEqual([sample(0.4), sample(0.8)], [4, 4])
  split.commit()
  assert.deepEqual(rules.state(), { held: true })
  assert.equal(rules.movement()?.owner, 'fixture')
  rules.step(2, 20)
  assert.equal(rules.movement()?.x, 4)
  rules.step(3, 0, false, {}, 1)
  assert.equal(rules.movement()?.owner, null)
  assert.equal(rules.movement()?.x, 0)
})

test('物理锁在右边界延至下一步，同刻争占不发表运动或规则', () => {
  const a = { id: 'a', lineX: 10, target: 'first', value: true, effect: 'lock-motion' } as const
  const only = createPreviewRules([a], ['first'])
  only.step(0, 0)
  only.step(1, 10)
  assert.equal(only.movement()?.owner, null)
  const next = only.prepare(2, 20)
  assert.deepEqual(next.movement.trajectory, [{ from: 0, to: 1, fromX: 10, toX: 10 }])
  next.commit()
  assert.equal(only.movement()?.owner, 'a')

  const opposed = createPreviewRules([a, { ...a, id: 'b', target: 'second' }], ['first', 'second'])
  opposed.step(0, 0)
  opposed.step(1, 10)
  const before = opposed.movement()
  assert.throws(() => opposed.step(2, 20), /multiple owners/)
  assert.deepEqual(opposed.state(), {})
  assert.deepEqual(opposed.movement(), before)
})

test('限位在真正接触相位点亮，普通规则等到已采用步骤末端', () => {
  const rules = createPreviewRules(
    [
      { id: 'held', target: 'held', value: true, lineX: 4, effect: 'lock-motion' },
      { id: 'ordinary-line', target: 'passed', value: true, lineX: 3 },
      { id: 'ordinary-key', target: 'key', value: true, jumpBeforeX: 9 }
    ],
    ['held', 'passed', 'key']
  )
  rules.step(0, 0)
  rules.step(1, 10, true)
  assert.deepEqual(rules.stateAt(1, 0.35), {})
  assert.deepEqual(rules.stateAt(1, 0.4), { held: true })
  assert.deepEqual(rules.stateAt(1, 0.99), { held: true })
  assert.deepEqual(rules.stateAt(1, 1), { held: true, passed: true, key: true })
  assert.equal(rules.readAt(1, 0.4), 4)
  assert.throws(() => rules.stateAt(0, 0.4), /missing committed rule display/)
})
