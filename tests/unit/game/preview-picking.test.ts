import assert from 'node:assert/strict'
import test from 'node:test'
import { createPreviewPicking, type PreviewView } from '../../../packages/engine/game/src/preview-picking.ts'

const view: PreviewView = {
  viewId: 'preview',
  width: 100,
  height: 100,
  targets: [
    { objectId: 'a', generation: 2, origin: [10, 10], visible: [[11, 10, 5, 20]] },
    { objectId: 'b', generation: 4, origin: [31, 10], visible: [[31, 10, 5, 20]] }
  ]
}

test('点选使用实际显示帧及局部坐标，下一帧交换位置也不改选为另一个对象', () => {
  const picker = createPreviewPicking()
  picker.publish(2, view)
  picker.click(12, 12, true, 3)
  const later = { ...view, targets: [{ ...view.targets[1]!, visible: [[11, 10, 5, 20]] as const }, view.targets[0]!] }
  assert.deepEqual(picker.receipt(), [])
  picker.publish(2, later)
  picker.adopt(3, (id) => later.targets.find((target) => target.objectId === id)?.generation)
  assert.deepEqual(picker.receipt(), [
    {
      sequence: 0,
      accepted: true,
      tick: 3,
      seen: { frame: 2, revision: 1, viewId: 'preview', viewport: [100, 100], point: [12, 12] },
      target: { objectId: 'a', generation: 2, localPoint: [2, 2] }
    }
  ])
})

test('未显示、空白、暂停、旧代次和停止前未采纳的点选各自拒绝', () => {
  const picker = createPreviewPicking()
  picker.click(12, 12, true)
  picker.publish(1, view)
  picker.click(10, 10, true, 2)
  picker.click(12, 12, false)
  picker.click(12, 12, true, 2)
  picker.adopt(2, () => 3)
  picker.publish(2, { ...view, targets: [{ ...view.targets[0]!, generation: 3 }] })
  picker.click(12, 12, true, 3)
  picker.cancel('stopped')
  assert.deepEqual(
    picker.receipt().map((r) => (r.accepted ? 'accepted' : r.reason)),
    ['no-presented-frame', 'no-object', 'paused', 'object-changed', 'stopped']
  )
})

test('已点对象离开视口仍可按身份采纳，不能新点或误选替代对象', () => {
  const picker = createPreviewPicking()
  picker.publish(2, view)
  picker.click(12, 12, true, 3)
  const hidden = { ...view.targets[0]!, origin: [101, 10] as const, visible: [] }
  picker.adopt(3, (id) => (id === hidden.objectId ? hidden.generation : undefined))
  picker.publish(3, { ...view, targets: [hidden] })
  picker.click(12, 12, true, 4)
  const [adopted, blank] = picker.receipt()
  assert.ok(adopted?.accepted)
  assert.deepEqual(adopted.target, { objectId: 'a', generation: 2, localPoint: [2, 2] })
  assert.ok(blank && !blank.accepted)
  assert.equal(blank.reason, 'no-object')

  picker.publish(4, view)
  picker.click(12, 12, true, 5)
  picker.adopt(5, () => undefined)
  const gone = picker.receipt()[2]
  assert.ok(gone && !gone.accepted)
  assert.equal(gone.reason, 'object-changed')
})

test('反打局部坐标与原视图一致，积压时改画面不提交点选', () => {
  const picker = createPreviewPicking()
  picker.publish(2, view)
  picker.click(12, 12, true, 5)
  picker.publish(4, {
    ...view,
    viewId: 'reverse',
    targets: [{ ...view.targets[0]!, origin: [90, 10], xAxis: -1, visible: [[84, 10, 5, 20]] }]
  })
  picker.click(88, 12, true, 5)
  picker.adopt(4, () => {
    throw new Error('cannot commit before chosen tick')
  })
  assert.deepEqual(picker.receipt(), [])
  picker.adopt(5, () => 2)
  const [before, after] = picker.receipt()
  assert.ok(before?.accepted && after?.accepted)
  assert.deepEqual(before.target, after.target)
  assert.notEqual(before.seen.viewId, after.seen.viewId)
})
