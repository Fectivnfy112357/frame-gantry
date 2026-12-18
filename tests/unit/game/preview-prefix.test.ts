import assert from 'node:assert/strict'
import test from 'node:test'
import { createPreviewSession } from '../../../packages/engine/game/src/preview-session.ts'
import { readPreviewPrefix } from '../../../packages/engine/game/src/preview-prefix.ts'

const record = (arg: object = {}) =>
  JSON.stringify({
    format: 'framegantry-local-preview-prefix/2',
    identity: 'same',
    ticks: 3,
    script: [{ frame: 1, left: true, right: false, jump: false }],
    ...arg
  })

test('续演只重算已采用输入，忽略磁盘中的结果和未采用动作', () => {
  const prefix = readPreviewPrefix(record({ rules: ['not trusted'], decisions: ['not adopted'] }), 'same', 8)
  const seen: unknown[] = []
  const branch = createPreviewSession(10, 8, 8, (tick, input) => seen.push([tick, input.left]), prefix)
  assert.deepEqual(seen, [
    [0, false],
    [1, true],
    [2, true]
  ])
  assert.equal(branch.receipt().ticksCommitted, 3)
  branch.resume(10)
  branch.input(10, 'left', false)
  assert.equal(branch.pulse(100_010)?.frame, 3)
  assert.deepEqual(seen.at(-1), [3, false])
  assert.deepEqual(prefix.script, [{ frame: 1, left: true, right: false, jump: false }])
})

test('拒绝不同生成产物、未提交步以及重复或无效输入', () => {
  assert.throws(() => readPreviewPrefix(record(), 'other', 8), /incompatible/)
  assert.throws(
    () => readPreviewPrefix(record({ format: 'framegantry-local-preview-prefix/1' }), 'same', 8),
    /incompatible/
  )
  assert.throws(() => readPreviewPrefix(record({ ticks: 1 }), 'same', 8), /invalid adopted/)
  assert.throws(() => readPreviewPrefix(record({ script: [{ frame: 1, left: 'true' }] }), 'same', 8), /invalid adopted/)
  const key = { frame: 0, left: true, right: false, jump: false }
  assert.throws(() => readPreviewPrefix(record({ script: [key, key] }), 'same', 8), /invalid adopted/)
})
