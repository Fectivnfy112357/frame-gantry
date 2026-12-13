import test from 'node:test'
import assert from 'node:assert/strict'
import { resolveDesign, type IllustrationDesign } from '../../../packages/engine/authoring/src/figure/design.ts'
import { headMesh, view, projectHead, type Vertex } from '../../../packages/engine/authoring/src/figure/cranium.ts'
import { skeleton } from '../../../packages/engine/authoring/src/figure/outfit.ts'
import { composeFigure } from '@framegantry/authoring/internal'
import { install } from '../../../packages/engine/authoring/src/vendor-entry.ts'

test('UT-ILLUSTRATION-01 颅面边反向成对且转头保距，俯仰绕耳轴', () => {
  const mesh = headMesh(0.5)
  const edges = new Set<string>()
  for (const [a, b, c] of mesh.triangles) {
    for (const [u, v] of [
      [a, b],
      [b, c],
      [c, a]
    ] as const) {
      assert.ok(mesh.vertices[u] && u !== v && !edges.has(u + ' ' + v))
      edges.add(u + ' ' + v)
    }
  }
  for (const edge of edges) assert.ok(edges.has(edge.split(' ').reverse().join(' ')))
  assert.equal(mesh.vertices.length - edges.size / 2 + mesh.triangles.length, 2)
  const dist = ([x, y, z]: Vertex, [a, b, c]: Vertex) => Math.hypot(x - a, y - b, z - c)
  const ear: Vertex = [50, 9, 0],
    nose = mesh.surface(0, 18)
  for (const yaw of [-90, 0, 90]) {
    const up = view(yaw, 25),
      down = view(yaw, -25)
    assert.deepEqual(up.project(ear), down.project(ear))
    assert.ok(up.project(nose)[1] + 40 < down.project(nose)[1])
    for (const p of mesh.vertices) assert.ok(Math.abs(dist(p, ear) - dist(up.turn(p), up.turn(ear))) < 1e-8)
  }
  const side = projectHead(resolveDesign({ subject: 'bust', yaw: 90 }))
  assert.ok(side.nose[0] > side.mouth[0] && side.mouth[0] > side.chin[0])
})
test('UT-ILLUSTRATION-02 远眼在遮挡前收窄，近眼在正侧面仍可见', () => {
  for (const sign of [-1, 1]) {
    let prev = Infinity,
      initial = 0
    for (let yaw = 55; yaw <= 70; yaw++) {
      const h = projectHead(resolveDesign({ subject: 'bust', yaw: sign * yaw }))
      const far = h.eyes.find((e) => e.sign === sign)!
      const width = far.width * far.alpha
      if (yaw === 55) {
        initial = width
        assert.ok(initial > 0)
      } else assert.ok(width <= prev && prev - width < initial * 0.32)
      prev = width
    }
    assert.equal(prev, 0)
    for (const pitch of [-25, 0, 25]) {
      const h = projectHead(resolveDesign({ subject: 'bust', yaw: 90 * sign, pitch }))
      assert.deepEqual(
        h.eyes.filter((e) => e.alpha > 0).map((e) => e.sign),
        [-sign]
      )
    }
  }
})
test('UT-ILLUSTRATION-03 换装不动关节，身高影响骨长，手腕跟随演唱和撑伞目标', () => {
  for (const pose of ['balance', 'dash', 'rest', 'stroll', 'sing'] as const) {
    const d = resolveDesign({ subject: 'figure', pose })
    const body = skeleton(d)
    assert.deepEqual(body.limbs, skeleton({ ...d, clothes: 'apron' }).limbs)
    assert.notDeepEqual(body.limbs, skeleton({ ...d, stature: 0.1 }).limbs)
    const { shoulder, elbow, wrist } = body.limbs[0]!
    assert.ok(Math.abs(Math.hypot(wrist[0] - elbow[0], wrist[1] - elbow[1]) - 96) < 1e-6)
    if (pose === 'stroll') assert.deepEqual(wrist, body.trunk([-113, -119 - 32 * d.energy]))
    if (pose === 'sing') assert.ok(wrist[1] < shoulder[1])
  }
})
test('UT-ILLUSTRATION-04 极限姿态与三种取景均生成有限轮廓，禁止不明参数', () => {
  for (const subject of ['bust', 'figure', 'floating'] as const)
    for (const framing of ['full', 'eye', 'face'] as const) {
      const scene = composeFigure({ subject, framing, yaw: -90, pitch: 25, tilt: -20, volume: 1, wind: -1, detail: 1 })
      assert.ok(scene.layers.length > 5)
      for (const l of scene.layers) assert.ok(l.contour.length >= 3 && l.contour.every((p) => p.every(Number.isFinite)))
    }
  for (const [key, value] of Object.entries({
    subject: 'photo',
    yaw: 91,
    width: 10.5,
    height: Infinity,
    pitch: 26,
    pose: 'rest',
    layers: [],
    callback: () => {},
    gaze: NaN,
    framing: 'raw',
    palette: 'constructor'
  })) {
    assert.throws(() => composeFigure({ subject: 'bust', [key]: value } as IllustrationDesign), {
      code: 'E_AUTHORING_ILLUSTRATION',
      path: '/' + key
    })
  }
  const channel = install({})
  assert.ok(!('illustrate' in channel.query))
  assert.throws(() => channel.solve.illustrate(null, { subject: 'eye' }), { path: '/pixi' })
})
