import test from 'node:test'
import assert from 'node:assert/strict'
import * as T from 'three'
import { bindSurfaceQueries } from '../../../packages/engine/scene3d/src/geometry/surface-selection.ts'
import { spaceLayout } from '../../../packages/engine/scene3d/src/architecture/layout.ts'

test('同一个布置换到窄房间能报告越界对象；支撑、通道和净空互不替代', () => {
  const floor = new T.Mesh(new T.PlaneGeometry(12, 12).rotateX(-Math.PI / 2))
  floor.position.y = 1.5
  floor.updateWorldMatrix(true, false)
  const surfaces = bindSurfaceQueries(T, [{ mesh: floor, surfaceId: 'floor' }])
  const common = {
    boundary: { min: [-8, -8] as const, max: [8, 8] as const },
    clearance: { min: [-8, 0, -8] as const, max: [8, 3, 8] as const },
    passages: [{ id: 'exit', footprint: { min: [-4, -2] as const, max: [-2, 2] as const } }],
    surfaces
  }
  const footprint = { min: [1, 1] as const, max: [4, 4] as const }
  const room = spaceLayout(common)
  const item = room.place('desk', footprint, 1, [1, 2])
  assert.ok(item.accepted)
  assert.equal(item.support.length, 5)
  assert.ok(item.support.every((p) => p.surfaceId === 'floor' && Math.abs(p.worldPoint[1] - 1.5) < 1e-12))
  assert.ok(Math.abs(item.clearance.max[1] - 2.5) < 1e-12)
  const narrow = spaceLayout({ ...common, boundary: { min: [-2, -2], max: [2, 6] } })
  assert.deepEqual(narrow.place('desk', footprint, 1, [1, 2]), {
    id: 'desk',
    footprint,
    accepted: false,
    reason: 'outside'
  })
  assert.equal(room.place('bench', { min: [-3, -1], max: [-1, 1] }, 1, [1, 2]).accepted, false)
  assert.deepEqual(room.place('bench', { min: [-3, -1], max: [-1, 1] }, 1, [1, 2]), {
    id: 'bench',
    footprint: { min: [-3, -1], max: [-1, 1] },
    accepted: false,
    reason: 'passage',
    blocker: 'exit'
  })
  const noSupport = room.place('crate', { min: [6, 6], max: [7, 7] }, 1, [1, 2])
  assert.ok(!noSupport.accepted && noSupport.reason === 'unsupported')
  const tooTall = room.place('shelf', footprint, 1.7, [1, 2])
  assert.ok(!tooTall.accepted && tooTall.reason === 'clearance')
})
