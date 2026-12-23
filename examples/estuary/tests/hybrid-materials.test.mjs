import assert from 'node:assert/strict'
import test from 'node:test'
import * as THREE from 'three'
import { install } from '../../../packages/engine/scene3d/src/vendor-entry.ts'
import { citySurfaces } from '../src/materials.mjs'
import { waterfront } from '../src/waterfront.mjs'

test('混合模式以玻璃为首表面，保留室内发光层，关闭额外透射绘制', () => {
  const maps = { field: new THREE.Texture(), glass: new THREE.Texture(), ads: new THREE.Texture() }
  const surfaces = (hybrid) => {
    const pick = citySurfaces({ three: THREE }, maps, hybrid)
    const base = new THREE.BoxGeometry()
    return (type, k) => pick(type, k, [0.3, 0.4, 0.5], 0, 50, 84, 60, base).material
  }
  const hybrid = surfaces(true),
    traced = surfaces(false)
  for (const [type, k] of [
    ['rounded', 6],
    ['face', 4],
    ['canopy', 4]
  ]) {
    const pane = hybrid(type, k)
    assert.ok(pane.isMeshPhysicalMaterial && pane.transparent && pane.opacity > 0 && pane.opacity < 1)
    assert.ok(pane.depthWrite && pane.depthTest && pane.side === THREE.FrontSide)
    assert.equal(pane.transmission, 0)
    assert.equal(pane.emissive.getHex(), 0)
    assert.ok(pane.clearcoat > 0 && pane.userData.rayStrength > 0)
    const full = traced(type, k)
    assert.ok(full.transmission > 0 && !full.transparent)
    assert.equal(full.userData.rayStrength, undefined)
  }
  const room = hybrid('rounded', 7)
  assert.equal(room.emissiveMap, maps.glass)
  assert.ok(!room.transparent && room.emissiveIntensity > 0)
  assert.ok(hybrid('chassis', 4).userData.rayStrength > 0)
  assert.equal(hybrid('rounded', 1).userData.rayStrength, undefined)
  assert.equal(hybrid('face', 3).emissiveMap, maps.ads)
})

test('混合模式的湿路和港池接收射线反射，跳帧后的波高与法线保持全光追的形状', (t) => {
  const host = new THREE.Scene()
  const scene3d = install({ THREE }).bind(
    { 'color.asphalt': '#282632', 'color.grit': '#5c5961', 'color.silt': '#877469' },
    { readScene: () => host, retainResource: (resource) => t.after(() => resource.dispose()) }
  )
  function mount(hybrid) {
    const scene = new THREE.Scene()
    const draw = waterfront({ three: THREE, scene3d }, scene, hybrid)
    const road = scene.children.find((o) => o.material.clearcoatMap)
    const basin = scene.children.find((o) => o.material.ior === 1.333)
    assert.ok(road && basin)
    for (const obj of [road, basin]) assert.equal(obj.material.userData.rayStrength > 0, hybrid)
    assert.equal(scene.children.filter((o) => o.material.userData.rayStrength > 0).length, hybrid ? 2 : 0)
    return { draw, attributes: basin.geometry.attributes }
  }
  const hybrid = mount(true),
    full = mount(false)
  for (const time of [0, 1317 / 60, 548 / 60, 0]) {
    hybrid.draw(time)
    full.draw(time)
    for (const attribute of ['position', 'normal']) {
      const a = hybrid.attributes[attribute].array
      const b = full.attributes[attribute].array
      assert.equal(a.length, b.length)
      assert.ok(a.every((v, i) => Math.abs(v - b[i]) < 1e-6))
    }
  }
})
