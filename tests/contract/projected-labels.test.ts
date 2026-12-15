import test from 'node:test'
import assert from 'node:assert/strict'
import * as THREE from 'three'
import { projectScreenPoint } from '@framegantry/scene3d'
import { placeScreenLabel } from '@framegantry/authoring/internal'
import type { ScreenProjection } from '@framegantry/schema'

const viewport = { width: 200, height: 100 }
const req = { viewId: 'a', width: 24, height: 12, margin: 10, gap: 4 }
const camera = new THREE.PerspectiveCamera(90, 2, 1, 10)
camera.updateMatrixWorld()
const project = (point: [number, number, number], viewId = 'a', cam = camera) =>
  projectScreenPoint(THREE, cam, point, viewport, { objectId: 'actor', resultName: 'head', viewId, seconds: 0.125 })

test('屏幕四态分别处理实际视图裁剪，镜后方向不被透视反转', () => {
  const center = project([0, 0, -5])
  const placed = placeScreenLabel(center, { ...req, requireVisible: false })
  assert.deepEqual(placed.point, [100, 50])
  assert.deepEqual(placed.leader, [
    [100, 50],
    [104, 50]
  ])
  assert.equal(placed.state, 'inside')
  assert.equal(placed.visibility?.kind, 'unknown')
  assert.equal(placeScreenLabel(center, req).hiddenReason, 'unknown')
  assert.equal(placeScreenLabel(project([0, 0, 1]), req).state, 'behind')
  for (const z of [0, 1]) {
    for (const side of [-1, 1]) {
      const behind = project([side, 0, z])
      assert.equal(placeScreenLabel(behind, req).hiddenReason, 'behind')
      const edge = placeScreenLabel(behind, { ...req, offscreen: 'edge' })
      assert.equal(edge.state, 'edge')
      assert.equal(edge.clip, 'behind')
      assert.deepEqual(edge.point, [100 + side * 90, 50])
      assert.deepEqual(edge.leader?.[0], edge.point)
      assert.equal(edge.visibility?.kind, 'unknown')
    }
    const rear = project([0, 0, z])
    assert.equal(placeScreenLabel(rear, { ...req, offscreen: 'edge' }).hiddenReason, 'no-direction')
    assert.throws(() => placeScreenLabel(rear, { ...req, offscreen: 'require-edge' }), {
      code: 'E_DOMAIN_2D_LABEL_DIRECTION'
    })
  }
  for (const point of [
    [0, 0, -0.5],
    [0, 0, -11]
  ] as const) {
    const removed = placeScreenLabel(project([...point]), { ...req, offscreen: 'edge' })
    assert.equal(removed.state, 'clipped')
    assert.equal(removed.leader, null)
  }
  const outside = placeScreenLabel(project([-9, 0, -2]), { ...req, offscreen: 'edge' })
  assert.deepEqual(outside.point, [10, 50])
  assert.equal(outside.clip, 'lateral')
})

test('双视图声明顺序和重复读同一帧不影响所选锚点，缺席不读取旧结果', () => {
  const bCamera = new THREE.OrthographicCamera(-2, 2, 1, -1, 1, 10)
  bCamera.updateMatrixWorld()
  const a = project([1, 0, -2])
  const b = project([1, 0, -2], 'b', bCamera)
  const request = { ...req, requireVisible: false }
  const label = (order: ScreenProjection[]) =>
    placeScreenLabel(order.find((p) => p.viewId === request.viewId) ?? null, request)
  assert.deepEqual(label([a, b]), label([b, a]))
  assert.notDeepEqual(label([a, b]).point, placeScreenLabel(b, { ...request, viewId: 'b' }).point)
  assert.equal(label([b]).hiddenReason, 'absent')
  assert.equal(label([]).leader, null)
  assert.deepEqual(label([a, b]), label([b, a]))
  assert.equal(placeScreenLabel(b, request).hiddenReason, 'absent')
  const visible = { ...a, visibility: { kind: 'visible' } as const }
  const text = placeScreenLabel(visible, req)
  const conflict = placeScreenLabel(visible, { ...req, obstacle: text.box! })
  assert.equal(conflict.obstruction, true)
  assert.deepEqual(conflict.box, text.box, '02 只报告重叠，不自行移动文字')
  const moved = placeScreenLabel(visible, { ...req, obstacle: text.box!, textOffset: [0, 25] })
  assert.equal(moved.obstruction, false)
  assert.notDeepEqual(moved.box, text.box)
  assert.deepEqual(moved.point, text.point)
  assert.deepEqual(moved.leader?.[0], text.leader?.[0])
  const occluded: ScreenProjection = { ...a, visibility: { kind: 'occluded', by: ['screen'], evidence: 'depth' } }
  assert.equal(placeScreenLabel(occluded, request).hiddenReason, 'occluded')
})
