import assert from 'node:assert/strict'
import test from 'node:test'
import * as THREE from 'three'
import { MeshBVH } from 'three-mesh-bvh'
import { install } from '../../packages/engine/scene3d/src/vendor-entry.ts'
import { stairParts } from '../../packages/engine/scene3d/src/architecture/parts.ts'
import { bridge } from '../../examples/skybridge/src/bridge.mjs'
import { palette, workshop } from '../../examples/skybridge/src/workshop.mjs'

test('天桥两侧主拱均不侵入四个上行梯段的踏步与扶手净空', (t) => {
  const scene = new THREE.Scene()
  const scene3d = install({ THREE }).bind(
    {},
    { readScene: () => scene, retainResource: (g) => t.after(() => g.dispose()) }
  )
  const ctx = { three: THREE, scene3d }
  const kit = workshop(ctx)
  const arcs = t.mock.method(kit, 'arc')
  const stairs = t.mock.method(kit, 'stairs')
  const rails = t.mock.method(kit, 'rail')
  bridge(ctx, kit, palette(ctx, true))

  const flights = stairs.mock.calls.map((call) => call.arguments)
  const deck = Math.max(...flights.map(([, end]) => end[1]))
  const upper = flights.filter(([, end]) => end[1] === deck)
  const corners = upper.map(([, [x, , z]]) => [Math.sign(x), Math.sign(z)])
  assert.deepEqual(corners.sort(), [
    [-1, -1],
    [-1, 1],
    [1, -1],
    [1, 1]
  ])

  // 用跨中线且竖向跨度大于上段楼梯高度的条件排除膜顶卷边，不锁死拱脚标高与曲率。
  const rise = Math.min(...upper.map(([a, b]) => b[1] - a[1]))
  const ribs = arcs.mock.calls
    .map(({ result }) => {
      const bounds = new THREE.Box3().setFromObject(result)
      return { mesh: result, bounds }
    })
    .filter(({ bounds: { min, max } }) => min.x < 0 && max.x > 0 && max.y > deck && max.y - min.y > rise)
  assert.deepEqual(ribs.map(({ bounds }) => Math.sign(bounds.getCenter(new THREE.Vector3()).z)).sort(), [-1, 1])
  const surfaces = ribs.map(({ mesh }) => ({
    bvh: new MeshBVH(mesh.geometry),
    inverse: mesh.matrixWorld.clone().invert()
  }))

  const blocked = []
  for (const [start, end, width, count] of upper) {
    const [x, , z] = end
    const sides = rails.mock.calls.filter(({ arguments: [path] }) => {
      const [rx, ry, rz] = path.at(-1)
      return ry === deck && rz === z && Math.abs(rx - x) <= width / 2
    })
    assert.deepEqual(sides.map(({ result }) => Math.sign(result.at(-1)[0] - x)).sort(), [-1, 1])
    const height = Math.max(...sides.map(({ arguments: [, h, , thickness] }) => h + thickness / 2))
    // 逐级检查到扶手上缘，避免把斜梯下的空间也计入通道。
    const clashes = stairParts(start, end, width, count).some(({ position, size }) => {
      const box = new THREE.Box3().setFromCenterAndSize(new THREE.Vector3(...position), new THREE.Vector3(...size))
      box.max.y += height
      return surfaces.some(({ bvh, inverse }) => bvh.intersectsBox(box, inverse))
    })
    if (clashes) blocked.push({ x, z })
  }
  assert.deepEqual(blocked, [], '主拱侵入梯口')
})
