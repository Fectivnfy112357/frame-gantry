import assert from 'node:assert/strict'
import test from 'node:test'
import * as T from 'three'
import { createOccluderQuery, snapshotBounds } from '../../../packages/engine/scene3d/src/geometry/bounds.ts'

test('同帧变换后世界盒命中有序，只返回段内的几何遮挡体', () => {
  const parent = new T.Group()
  parent.rotation.y = Math.PI / 2
  parent.scale.set(-2, 0.5, 1)
  const geometry = new T.BoxGeometry(2, 2, 2)
  const near = new T.Mesh(geometry)
  const far = new T.Mesh(geometry)
  const behind = new T.Mesh(geometry)
  const aside = new T.Mesh(geometry)
  near.position.z = 3
  far.position.z = 6
  behind.position.z = 13
  aside.position.set(0, 10, 4)
  parent.add(near, far, behind, aside)
  const rows = [behind, aside, far, near].map((object, i) =>
    snapshotBounds(T, ['behind', 'aside', 'far', 'near'][i]!, object, 1.25)
  )
  const query = createOccluderQuery(T, () => rows)
  const blocked = query.blockersOf(1.25, [0, 0, 0], [10, 0, 0])
  assert.deepEqual(
    blocked.map(({ objectId }) => objectId),
    ['near', 'far']
  )
  assert.ok(Math.abs(blocked[0]!.distance - 2) < 1e-12)
  assert.ok(Math.abs(blocked[1]!.distance - 5) < 1e-12)
  assert.deepEqual(Object.keys(blocked[0]!).sort(), ['distance', 'objectId'])
  assert.throws(() => query.blockersOf(2, [0, 0, 0], [10, 0, 0]), {
    code: 'E_BOUNDS_TIME',
    pointer: '/bounds/behind'
  })
  assert.throws(() => query.blockersOf(1.25, [0, 0, 0], [0, 0, 0]), {
    code: 'E_BOUNDS_INPUT',
    pointer: '/ray'
  })
  near.position.z = 15
  assert.deepEqual(
    query.blockersOf(1.25, [0, 0, 0], [10, 0, 0]).map(({ objectId }) => objectId),
    ['near', 'far']
  )
  const next = createOccluderQuery(T, (s) => [snapshotBounds(T, 'near', near, s), snapshotBounds(T, 'far', far, s)])
  assert.deepEqual(
    next.blockersOf(2, [0, 0, 0], [10, 0, 0]).map(({ objectId }) => objectId),
    ['far']
  )
})
