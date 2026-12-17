import { test } from 'node:test'
import assert from 'node:assert/strict'
import { prepareSourceSteps } from '../../../packages/engine/scene3d/src/motion/source-steps.ts'

function makeSource(lockAt: number) {
  const h = 0.01
  const journal: string[] = []
  let reject = false
  const source = prepareSourceSteps({
    startTick: 0,
    state: { displacement: 0 },
    dt: h,
    propose(state, tick) {
      const start = tick * h
      const limit = Math.max(0, lockAt - start)
      const sample = (offset: number) => ({ displacement: state.displacement + Math.min(offset, limit) })
      return { end: sample(h), atStart: () => sample(0), at: sample, event: limit < h && start <= lockAt }
    },
    record(proposal, tick) {
      if (reject) throw new Error('rejected before publication')
      if (proposal.event) journal.push(`${tick}:lock`)
    }
  })
  return { source, journal, rejectDraft: (value: boolean) => (reject = value) }
}

test('10ms 源步 4ms 接合，查询不推进状态或日志，丢弃失败草案可从原状态恢复', () => {
  const { source, journal, rejectDraft } = makeSource(0.004)
  for (const [offset, want] of [
    [0.003, 3],
    [0.004, 4],
    [0.008, 4]
  ] as const)
    assert.equal(source.prospective(offset).displacement * 1000, want)
  assert.equal(source.evaluations, 1)
  assert.equal(source.committed().displacement, 0)
  assert.deepEqual(journal, [])
  rejectDraft(true)
  assert.throws(() => source.advanceTo(1), /rejected/)
  assert.equal(source.committed().displacement, 0)
  assert.deepEqual(journal, [])
  rejectDraft(false)
  source.advanceTo(1)
  assert.equal(source.evaluations, 2)
  assert.equal(source.committed().displacement * 1000, 4)
  assert.deepEqual(journal, ['0:lock'])
  assert.throws(() => source.advanceTo(0), /invalid target tick/)
})

test('恰在源步终点的事件属于下一步，读取即时状态不能提交事件', () => {
  const { source, journal } = makeSource(0.01)
  assert.throws(() => source.prospective(0.01), /half-open/)
  source.advanceTo(1)
  assert.deepEqual(journal, [])
  assert.equal(source.prospective(0).displacement * 1000, 10)
  assert.deepEqual(journal, [])
  source.advanceTo(2)
  assert.deepEqual(journal, ['1:lock'])
})
