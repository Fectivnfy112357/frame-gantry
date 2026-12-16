import test from 'node:test'
import assert from 'node:assert/strict'
import { Brush } from '../../../packages/engine/authoring/src/geometry/brush.ts'
import { clearOf, perspective, subjectLayout } from '../../../packages/engine/authoring/src/geometry/perspective.ts'
test('笔触细分按局部投影放大，直线收尖保留中间压力', () => {
  const b = new Brush([])
  const path = (q: Brush) => q.path([0, 0], [4, 4, 8, 0])
  assert.ok(path(b.local([0, 0], 45, -10, 10)).length > path(b).length)
  b.stroke(
    '#ffffff',
    [
      [0, 0],
      [10, 0]
    ],
    [0, 4, 0]
  )
  assert.deepEqual(b.layers[0]!.contour.slice(0, 3), [
    [0, 0],
    [5, -2],
    [10, 0]
  ])
})
test('远排先画且向消失点收敛，主体移动受剩余留白约束，装饰避让随投影变化', () => {
  const c = perspective([120, 90], 120, 1)
  const rows = c.rows(3, 2, 1)
  assert.deepEqual(
    rows.map((r) => r.scale),
    [30, 40, 60]
  )
  assert.deepEqual(c.project(1, 1, 2), [180, 90])
  assert.throws(() => c.project(1, 1, 0), RangeError)
  assert.equal(subjectLayout(100, 96, 1, 'right'), 52)
  assert.equal(subjectLayout(100, 96, 1, 'left'), 48)
  assert.equal(clearOf([4, 0], 1, [{ center: [1, 0], radius: 2 }]), false)
  assert.equal(clearOf([4, 0], 1, [{ center: [0, 0], radius: 2 }]), true)
})
