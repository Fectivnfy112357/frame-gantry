import assert from 'node:assert/strict'
import { test } from 'node:test'
import { routeAnchors } from '../../../packages/engine/authoring/src/geometry/anchor-route.ts'

test('UT-QP1-09 相对边锚与正交接线；移动框会改变端点，缺锚和逆向拒绝', () => {
  const panels = { left: [0, 0, 10, 20], right: [30, 10, 10, 20] } as const
  const from = { panel: 'left', edge: 'east', t: 0.25 } as const
  const to = { panel: 'right', edge: 'west', t: 0.5 } as const
  assert.deepEqual(routeAnchors(panels, from, to), [
    [10, 5],
    [20, 5],
    [20, 20],
    [30, 20]
  ])
  assert.deepEqual(routeAnchors({ ...panels, right: [40, 10, 10, 20] }, from, to).at(-1), [40, 20])
  assert.throws(() => routeAnchors(panels, from, { ...to, panel: 'missing' }), /E_AUTHORING_ANCHOR_PANEL/)
  assert.throws(() => routeAnchors({ ...panels, right: [5, 10, 10, 20] }, from, to), /E_AUTHORING_ANCHOR_ROUTE/)
})
