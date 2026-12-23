import assert from 'node:assert/strict'
import test from 'node:test'
import * as THREE from 'three'
import { rngStream } from '@framegantry/det'
import { install } from '../../../packages/engine/scene3d/src/vendor-entry.ts'
import { frontage } from '../src/frontage.mjs'
import { traffic } from '../src/traffic.mjs'
import { sidewalk } from '../src/streetscape.mjs'
import { palette, workshop } from '../src/workshop.mjs'

function street(t) {
  const scene = new THREE.Scene()
  const colors = Object.fromEntries(
    ['road', 'gravel', 'dust', 'stone', 'chalk', 'wash'].map((k) => ['color.' + k, '#999999'])
  )
  const scene3d = install({ THREE }).bind(colors, {
    readScene: () => scene,
    retainResource: (g) => t.after(() => g.dispose())
  })
  const ctx = { three: THREE, scene3d, prim: { det: { rng: rngStream } }, frames: 96, fps: 24 }
  return { scene, ctx, m: palette(ctx, false) }
}

test('人行道两侧的砖面均朝上，纵横缝能露出砂浆，铺装止于路缘石外', (t) => {
  const { ctx, m } = street(t)
  for (const side of [-1, 1]) {
    const kit = workshop(ctx)
    sidewalk(ctx, kit, m, side)
    const floor = kit.finish()
    floor.updateMatrixWorld()
    const down = (x, z) =>
      new THREE.Raycaster(new THREE.Vector3(x * side, 1, z), new THREE.Vector3(0, -1, 0)).intersectObject(floor)
    const hits = down(12.4, 0.1)
    assert.equal(hits.length, 1)
    assert.ok(hits[0].face.normal.y > 0.99)
    assert.ok(hits[0].point.y > 0.1755)
    assert.equal(down(12.4, 0.225).length, 0)
    assert.equal(down(12.575, 0.1).length, 0)
    assert.ok(hits[0].object.material.vertexColors)
    const curb = down(12.1, 0.4)
    assert.ok(curb.length > 0)
    assert.ok(curb.every((hit) => hit.object.material !== hits[0].object.material))
    assert.ok(down(12.7, 0.45).length > 0)
  }
})

test('透过公交前窗和侧窗可见驾驶员和座椅，车辆跳帧后仍保留单层玻璃', (t) => {
  const { ctx, scene, m } = street(t)
  const move = traffic(ctx, scene, m)
  const coach = scene.children[0]
  function sight(start, dir) {
    const ray = new THREE.Raycaster(coach.localToWorld(new THREE.Vector3(...start)), new THREE.Vector3(...dir))
    return ray
      .intersectObject(coach)
      .slice(0, 2)
      .map((hit) => hit.object.material)
  }
  const v = m.vehicle
  for (const time of [0, 1, 0]) {
    move(time)
    scene.updateMatrixWorld()
    const [front, driver] = sight([-0.61, 2.14, 7], [0, 0, -1])
    assert.equal(front, v.windscreen)
    assert.equal(driver, m.skin)
    const [window, seat] = sight([2, 1.86, -3.81], [-1, 0, 0])
    assert.equal(window, v.saloon)
    assert.equal(seat, v.upholstery)
    assert.ok(front.transmission > 0 && window.transmission > 0)
  }
})

test('后排塔楼的窗面退到檐口后方，透过玻璃还能命中室内结构', (t) => {
  const { ctx, m } = street(t)
  const kit = workshop(ctx)
  frontage(ctx, kit, m, rngStream(714, 'district').next)
  const buildings = kit.finish()
  buildings.updateMatrixWorld()
  // 从后排第一栋塔楼正面一米处向内，分别取楼层边缘和同一开间的窗心。
  const outward = new THREE.Vector3(Math.sin(-0.14), 0, Math.cos(-0.14))
  function probe(height) {
    const origin = new THREE.Vector3(-24.35, height, -106).add(outward)
    origin.addScaledVector(new THREE.Vector3(outward.z, 0, -outward.x), 0.23)
    return new THREE.Raycaster(origin, outward.clone().negate(), 0, 4).intersectObject(buildings)
  }
  const [ledge] = probe(14.36)
  const [pane, ...inside] = probe(15.88)
  assert.ok(ledge.distance < pane.distance)
  assert.ok(pane.object.material.transmission > 0)
  assert.ok(inside.some((hit) => hit.distance > pane.distance && !hit.object.material.transmission))
})
