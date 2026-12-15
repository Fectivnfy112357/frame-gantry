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
test('UT-ILLUSTRATION-03 换装不动关节，身高影响骨长，演唱时手腕抬高', () => {
  for (const pose of ['balance', 'dash', 'rest', 'stroll', 'sing'] as const) {
    const d = resolveDesign({ subject: 'figure', pose })
    const body = skeleton(d)
    assert.deepEqual(body.limbs, skeleton({ ...d, clothes: 'apron' }).limbs)
    assert.notDeepEqual(body.limbs, skeleton({ ...d, stature: 0.1 }).limbs)
    const { shoulder, elbow, wrist } = body.limbs[0]!
    assert.ok(Math.abs(Math.hypot(wrist[0] - elbow[0], wrist[1] - elbow[1]) - 96) < 1e-6)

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

test('站立和散步分别支持空手与持伞；伞随腕定位且在握持手之后方', () => {
  for (const build of [0.2, 0.8])
    for (const pose of ['rest', 'stroll'] as const) {
      const figure = { subject: 'figure', pose, setting: 'rain', width: 240, height: 320, build } as const
      const empty = composeFigure({ ...figure, prop: 'none' })
      const held = composeFigure({ ...figure, prop: 'umbrella' })
      assert.ok(!empty.layers.some((l) => l.id?.startsWith('umbrella-')))
      const shaft = held.layers.find((l) => l.id === 'umbrella-0')
      assert.ok(shaft)
      const armIndex = held.layers.findIndex((l) => l.id === 'arm--1-0')
      assert.ok(armIndex > held.layers.indexOf(shaft))
      const p = [held.wrist[0], held.wrist[1]]
      // 柄条长侧边应当穿过腕心附近，而非仅仅共享画面中的大包围框。
      const dist = (a: number[], b: number[]) =>
        Math.abs((b[0]! - a[0]!) * (a[1]! - p[1]!) - (a[0]! - p[0]!) * (b[1]! - a[1]!)) /
        Math.hypot(b[0]! - a[0]!, b[1]! - a[1]!)
      assert.ok(
        shaft.contour.some((a, i) => {
          const b = shaft.contour[(i + 1) % shaft.contour.length]!
          const t =
            ((p[0]! - a[0]) * (b[0] - a[0]) + (p[1]! - a[1]) * (b[1] - a[1])) /
            ((b[0] - a[0]) ** 2 + (b[1] - a[1]) ** 2)
          return t > 0 && t < 1 && dist(a, b) < 3
        })
      )
      const armless = (prop: 'none' | 'umbrella') =>
        skeleton(resolveDesign({ ...figure, prop })).limbs.map(({ hip, knee, foot, shoulder }) => ({
          hip,
          knee,
          foot,
          shoulder
        }))
      assert.deepEqual(armless('none'), armless('umbrella'))
      assert.deepEqual(
        skeleton(resolveDesign({ ...figure, setting: 'transparent', prop: 'umbrella' })).limbs,
        skeleton(resolveDesign({ ...figure, prop: 'umbrella' })).limbs
      )
    }
  const dry = composeFigure({ subject: 'floating', setting: 'pool', width: 128, height: 96 })
  assert.equal(dry.ripple, undefined)
  assert.throws(
    () =>
      composeFigure({
        subject: 'floating',
        ripple: {
          mask: [
            [0, 0],
            [1, 1],
            [0, 1]
          ],
          direction: [0, 0],
          strength: 1
        }
      }),
    { path: '/ripple' }
  )
})
