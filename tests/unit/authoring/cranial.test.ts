import assert from 'node:assert/strict'
import test from 'node:test'
import { headForm, type Bust } from '../../../packages/engine/authoring/src/figure/head-form.ts'
import {
  camera,
  cranium,
  depthQuery,
  silhouette,
  type V
} from '../../../packages/engine/authoring/src/figure/cranial.ts'
import { illustration } from '../../../packages/engine/authoring/src/figure/illustration.ts'

const d: Bust = { subject: 'bust', model: 'spatial', width: 480, height: 600, yaw: 0, tilt: 0 }
const skull = cranium(headForm(d))
test('UT-AUTHORING-CRANIUM-01 整头网格闭合，转向与表情不改变基准形体', () => {
  const { vertices, triangles } = skull.mesh
  assert.deepEqual(cranium(headForm({ ...d, yaw: 79, pitch: -20, mood: 'joy' })).mesh, skull.mesh)
  assert.notEqual(cranium(headForm({ ...d, volume: 0 })).mesh.vertices[0]![1], vertices[0]![1])
  const edges = new Set<number>()
  for (const [a, b, c] of triangles) {
    for (const [u, v] of [
      [a, b],
      [b, c],
      [c, a]
    ] as const) {
      assert.ok(u !== v && vertices[u] && vertices[v])
      const id = u * vertices.length + v
      assert.ok(!edges.has(id))
      edges.add(id)
    }
  }
  for (const id of edges)
    assert.ok(edges.has((id % vertices.length) * vertices.length + Math.floor(id / vertices.length)))
  assert.equal(vertices.length - edges.size / 2 + triangles.length, 2)
  const dist = ([x, y, z]: V, [a, b, c]: V) => Math.hypot(x - a, y - b, z - c)
  const cam = camera(-73, 24)
  for (const v of vertices) {
    const ref = vertices[75]!
    assert.ok(Math.abs(dist(ref, v) - dist(cam.rotate(ref), cam.rotate(v))) < 1e-9)
  }
})
test('UT-AUTHORING-CRANIUM-02 侧面鼻尖超过唇与眉弓，俯仰绕耳轴而非相机横轴', () => {
  const right = silhouette(skull.mesh, camera(90, 0).project),
    left = silhouette(skull.mesh, camera(-90, 0).project)
  const x = right.row(18)[1]
  assert.ok(x > right.row(35)[1] && x > right.row(-12)[1])
  assert.ok(Math.abs(x + left.row(18)[0]) < 1e-8)
  const nose = skull.surface(0, 18)
  for (const yaw of [-90, -45, 0, 45, 90]) {
    const up = camera(yaw, 25),
      down = camera(yaw, -25)
    assert.deepEqual(up.project([50, 9, 0]), down.project([50, 9, 0]))
    assert.ok(up.project(nose)[1] < down.project(nose)[1] - 40)
  }
})
test('UT-AUTHORING-CRANIUM-03 视线与网格相交判远眼遮挡，最终图层保留近眼', () => {
  for (const yaw of [-90, -74, -30, 0, 30, 74, 90]) {
    const cam = camera(yaw, 0),
      depth = depthQuery(skull.mesh, cam)
    const two = Math.abs(yaw) <= 30
    for (const e of headForm(d).eyes) {
      const p = skull.surface(...e.at)
      assert.equal(cam.rotate(p)[2] + 0.55 >= depth(cam.project(p)), two || yaw * e.s < 0)
    }
    for (const pitch of [-25, 0, 25]) {
      const scene = illustration({ ...d, yaw, pitch })
      assert.equal(scene.layers.filter((l) => l.colors[0] === '#27182c').length, two ? 2 : 1)
      assert.ok(scene.layers.every((l) => l.contour.every((p) => p.every(Number.isFinite))))
    }
  }
  assert.equal(illustration({ ...d, yaw: 90, mood: 'rest' }).layers.filter((l) => l.colors[0] === '#27182c').length, 0)
})
test('UT-AUTHORING-CRANIUM-04 三维角度边界与原二维入口隔离', () => {
  for (const opts of [
    { yaw: 91 },
    { pitch: -26 },
    { pitch: NaN },
    { pitch: 0, model: undefined },
    { yaw: 31, model: undefined }
  ] as const)
    assert.throws(() => headForm({ ...d, ...opts }))
  assert.doesNotThrow(() => headForm({ ...d, yaw: -90, pitch: 25 }))
})

test('UT-AUTHORING-CRANIUM-05 远眼靠近侧缘时逐步收窄，避免从完整瞳孔跳到消失', () => {
  for (const sign of [-1, 1]) {
    let prev = Infinity,
      initial = 0
    for (let yaw = 55; yaw <= 66; yaw++) {
      const scene = illustration({ ...d, yaw: sign * yaw })
      const pupils = scene.layers.filter((l) => l.colors[0] === '#27182c')
      const far = pupils.length === 2 ? pupils[sign === 1 ? 1 : 0] : undefined
      const xs = far?.contour.map((p) => p[0]) ?? []
      const width = far ? Math.max(...xs) - Math.min(...xs) : 0
      if (yaw === 55) {
        assert.ok(width > 0)
        initial = width
      } else assert.ok(width <= prev && prev - width < initial / 4)
      prev = width
    }
    assert.equal(prev, 0)
  }
})
