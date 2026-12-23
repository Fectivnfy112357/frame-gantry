import assert from 'node:assert/strict'
import test from 'node:test'
import * as THREE from 'three'
import { install } from '../../../packages/engine/scene3d/src/vendor-entry.ts'
import { reflectionGeometry } from '../../../packages/engine/scene3d/src/render/ray-reflections.ts'
import { build } from '../src/blocks.ts'
import { citySurfaces } from '../src/materials.mjs'
import { glazedFloors } from '../src/offices.mjs'
import { waterfront } from '../src/waterfront.mjs'
import { cityGraph } from '../src/light.ts'
import { requestedFrames } from '../make-film.mjs'

function context(t) {
  const host = new THREE.Scene()
  const owned = new Set()
  t.after(() => {
    for (const resource of owned) resource.dispose()
  })
  const scene3d = install({ THREE }).bind(
    { 'color.asphalt': '#282632', 'color.grit': '#5c5961', 'color.silt': '#877469' },
    { readScene: () => host, retainResource: (item) => owned.add(item) }
  )
  const texture = () => new THREE.DataTexture(new Uint8Array(16), 2, 2)
  const maps = { field: texture(), glass: texture(), ads: texture() }
  const ctx = { three: THREE, scene3d, material: () => new THREE.MeshStandardMaterial() }
  return { ctx, maps, scene: new THREE.Scene() }
}

test('默认绘制完整影片，原帧请求保留跳帧顺序并拒绝越界和未知选项', () => {
  assert.equal(requestedFrames([]), undefined)
  assert.deepEqual(requestedFrames(['--frames', '548,0,548']), [548, 0, 548])
  for (const args of [
    ['--frames', '0,1320'],
    ['--frames', '5,'],
    ['--frames', '-1'],
    ['--frames', '1.1'],
    ['--frames'],
    ['--invalid', '1']
  ])
    assert.throws(() => requestedFrames(args))
})

test('同一图集的广告牌分别采样对应的画面，玻璃幕墙与车窗保持不同的光学响应', (t) => {
  const { ctx, maps } = context(t)
  const surface = citySurfaces(ctx, maps)
  const plane = new THREE.PlaneGeometry()
  for (let id = 0; id < 32; id++) {
    const { geometry, material } = surface('face', 3, [2, 2, 2], id, 5, 10, 1, plane)
    assert.equal(material.emissiveMap, maps.ads)
    const { uv } = geometry.attributes
    for (let i = 0; i < uv.count; i++) {
      assert.equal(Math.floor(uv.getX(i) * 4), id % 4)
      assert.equal(Math.floor(uv.getY(i) * 8), 7 - Math.floor(id / 4))
    }
  }
  const box = new THREE.BoxGeometry()
  const facade = surface('box', 1, [0.2, 0.3, 0.4], 0.45, 48, 160, 48, box)
  assert.equal(facade.material.emissiveMap, maps.glass)
  assert.ok(facade.material.clearcoat > 0)
  const window = surface('canopy', 4, [0.2, 0.3, 0.4], 0, 1, 1, 1, box)
  assert.ok(window.material.transparent && window.material.userData.rayStrength > 0)
})

test('主楼玻璃不发光，室内窗灯与实体楼板对齐', (t) => {
  const { ctx, maps } = context(t)
  const surface = citySurfaces(ctx, maps)
  const base = new THREE.BoxGeometry()
  const parts = []
  const place = (type, x, y, z, w, h, d, col, k, ry, rz, rx, v) => {
    if (type === 'rounded') parts.push({ w, y, h, ...surface(type, k, col, v, w, h, d, base) })
  }
  glazedFloors(place, 0, 0, 101, 89, 75.36, 438.03, [0.3, 0.4, 0.5], 0.5)
  const [outer, inner, ...floors] = parts
  assert.ok(outer.w > inner.w && outer.material.transparent && outer.material.clearcoat > 0)
  assert.equal(outer.material.emissive.getHex(), 0)
  assert.equal(outer.material.emissiveMap, null)
  assert.equal(inner.material.emissiveMap, maps.glass)
  assert.ok(inner.material.emissiveIntensity > 0)
  const { uv, normal } = inner.geometry.attributes
  const rows = []
  for (let i = 0; i < uv.count; i++) if (Math.abs(normal.getY(i)) < 0.7) rows.push(uv.getY(i) * 32)
  assert.equal(Math.max(...rows) - Math.min(...rows), floors.length + 1)
  const pitch = inner.h / (floors.length + 1)
  floors.forEach(({ y }, i) => assert.ok(Math.abs(y - (inner.y - inner.h / 2 + (i + 1) * pitch)) < 1e-6))
})

test('湿路有真实水膜，港池没有叠加路面，逆向跳帧后波浪回到原位置', (t) => {
  const { ctx, scene } = context(t)
  const waves = waterfront(ctx, scene)
  scene.updateMatrixWorld()
  const below = (x, z) =>
    new THREE.Raycaster(new THREE.Vector3(x, 3, z), new THREE.Vector3(0, -1, 0)).intersectObject(scene)
  const road = below(5, 1201)
  assert.ok(road[0].object.material.clearcoatMap?.isTexture)
  const height = (time) => {
    waves(time)
    const port = below(12.7, -333.4)
    assert.equal(port.length, 1)
    assert.ok(port[0].object.material.isMeshPhysicalMaterial)
    return port[0].point.y
  }
  const start = height(0)
  assert.notEqual(height(9), start)
  assert.equal(height(0), start)
})

test('静态街区提供反射索引，港池和运动中的车漆接收反射，交通按绝对时间复现', (t) => {
  const { ctx, scene, maps } = context(t)
  const move = build(ctx, scene, citySurfaces(ctx, maps))
  waterfront(ctx, scene)(0)
  const state = (time) => {
    move(time)
    scene.updateMatrixWorld()
    return scene.children.filter((o) => o.isGroup).map((o) => o.position.toArray())
  }
  const initial = state(0)
  assert.notDeepEqual(state(548 / 60), initial)
  assert.deepEqual(state(0), initial)
  const shot = { width: 1920, height: 1080 }
  const graph = cityGraph({ scene3d: { renderGraph: (spec) => spec } }, scene, shot)
  const pass = graph.passes.find((p) => p.id === graph.output)
  assert.equal(pass.kind, 'scene')
  assert.equal(pass.scene, scene)
  const { staticMeshes, receivers } = pass.rayReflections
  const { maps: sources, geometry } = reflectionGeometry(THREE, pass.rayReflections)
  geometry.dispose()
  assert.ok(sources.includes(maps.ads))
  assert.ok(sources.includes(maps.glass))
  assert.ok(staticMeshes.every((m) => m.userData.fixed && !m.material.transparent))
  assert.ok(receivers.some(({ mesh }) => mesh.material.clearcoatMap))
  assert.ok(receivers.some(({ mesh }) => !mesh.userData.fixed && mesh.material.clearcoat === 1))
  // 从上方直接检查航标楼顶，避免灯带封口盖住整个屋面。
  const ray = new THREE.Raycaster(new THREE.Vector3(-62.5, 300, 1823), new THREE.Vector3(0, -1, 0))
  const first = ray.intersectObjects(scene.children)[0]
  assert.ok(first.point.y > 183 && first.point.y < 185)
  assert.equal(first.object.material.emissive.getHex(), 0)
  assert.ok(receivers.some(({ mesh }) => mesh.material.transparent && !mesh.material.emissiveMap))
})
