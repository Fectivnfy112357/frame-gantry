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
  picker.publish(2, view, false)
  picker.click(12, 12, true)
  const later = { ...view, targets: [{ ...view.targets[1]!, visible: [[11, 10, 5, 20]] as const }, view.targets[0]!] }
  assert.deepEqual(picker.receipt(), [])
  picker.publish(4, later, true)
  assert.deepEqual(picker.receipt(), [
    {
      sequence: 0,
      accepted: true,
      tick: 4,
      seen: { frame: 2, viewId: 'preview', viewport: [100, 100], point: [12, 12] },
      target: { objectId: 'a', generation: 2, localPoint: [2, 2] }
    }
  ])
})

test('未显示、空白、暂停、旧代次和停止前未采纳的点选各自拒绝', () => {
  const picker = createPreviewPicking()
  picker.click(12, 12, true)
  picker.publish(1, view, false)
  picker.click(10, 10, true)
  picker.click(12, 12, false)
  picker.click(12, 12, true)
  picker.publish(2, { ...view, targets: [{ ...view.targets[0]!, generation: 3 }] }, true)
  picker.click(12, 12, true)
  picker.cancel('stopped')
  assert.deepEqual(
    picker.receipt().map((r) => (r.accepted ? 'accepted' : r.reason)),
    ['no-presented-frame', 'no-object', 'paused', 'object-changed', 'stopped']
  )
})

test('已点对象离开视口仍可按身份采纳，不能新点或误选替代对象', () => {
  const picker = createPreviewPicking()
  picker.publish(2, view, false)
  picker.click(12, 12, true)
  const hidden = { ...view.targets[0]!, origin: [101, 10] as const, visible: [] }
  picker.publish(3, { ...view, targets: [hidden] }, true)
  picker.click(12, 12, true)
  const [adopted, blank] = picker.receipt()
  assert.ok(adopted?.accepted)
  assert.deepEqual(adopted.target, { objectId: 'a', generation: 2, localPoint: [2, 2] })
  assert.ok(blank && !blank.accepted)
  assert.equal(blank.reason, 'no-object')

  picker.publish(4, view, false)
  picker.click(12, 12, true)
  picker.publish(5, { ...view, targets: [view.targets[1]!] }, true)
  const gone = picker.receipt()[2]
  assert.ok(gone && !gone.accepted)
  assert.equal(gone.reason, 'object-changed')
})
