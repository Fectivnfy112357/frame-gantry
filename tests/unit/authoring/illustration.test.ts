import { readFileSync } from 'node:fs'
import { partInputFields } from '../../../packages/engine/authoring/src/geometry/part-surface.ts'
import test from 'node:test'
import assert from 'node:assert/strict'
import { composeIllustration, prepareIllustrationPaint } from '@framegantry/authoring/internal'
import { install } from '../../../packages/engine/authoring/src/vendor-entry.ts'
import { solvePartSurface } from '../../../packages/engine/authoring/src/geometry/part-surface.ts'
import { renderIllustration } from '@framegantry/raster'

const viewport = { width: 200, height: 200 }
const segment = (id: string, angle: number, parent?: string) => ({
  id,
  angle,
  length: 0.25,
  ...(parent ? { parent } : {})
})
function slots(angle: number, join?: string) {
  return {
    linkages: [{ id: 'tree', root: [0.25, 0.5], segments: [segment('tip', angle, 'stem'), segment('stem', 0)] }],
    surfaceGroups: [
      { id: 'main', link: { chain: 'tree', segment: 'stem' }, width: 0.1, profile: [0.5, 0.5] },
      {
        id: 'offshoot',
        link: { chain: 'tree', segment: 'tip', ...(join ? { join } : {}) },
        width: 0.1,
        profile: [0.5, 0.5]
      },
      { id: 'end', attach: { group: 'offshoot', at: 1 }, length: 0.04, width: 0.03, material: 'warning' }
    ]
  }
}

test('父段绕接触点旋转，圆接缝填充外侧缺口，不改变真实端点、子件位置或投影', () => {
  for (const angle of [-90, 90]) {
    const raw = slots(angle),
      joined = slots(angle, 'round')
    for (const tilt of [0, 20]) {
      const parts = (s: typeof raw) => solvePartSurface({ ...s, surfaceTilt: tilt }, viewport)
      const a = parts(raw),
        b = parts(joined)
      assert.deepEqual(
        a.map((p) => p.root),
        b.map((p) => p.root)
      )
      assert.ok(
        Math.abs(
          b.find((p) => p.id === 'end/part-0')!.root.y -
            (100 + Math.sign(angle) * 50 * Math.cos((tilt * Math.PI) / 180))
        ) < 1e-7
      )
    }
    const opacity = (s: typeof raw) =>
      renderIllustration(composeIllustration({ ...viewport, slots: s })).data[
        4 * (200 * (100 - Math.sign(angle) * 4) + 104) + 3
      ]
    assert.equal(opacity(raw), 0)
    assert.equal(opacity(joined), 255)
  }
})
test('连杆输入冲突、环和无效参照不能进入绘制', () => {
  const a = slots(30)
  const draw = (s: Record<string, unknown>) => composeIllustration({ ...viewport, slots: s })
  assert.throws(() => draw(slots(30, 'bend')), { path: '/slots/surfaceGroups/1/link/join' })
  assert.throws(() => draw({ ...a, linkages: [{ ...a.linkages[0], target: [0, 0] }] }), { path: '/slots/linkages/0' })
  assert.throws(() => draw({ ...a, linkages: [{ ...a.linkages[0], segments: [segment('x', 0, 'x')] }] }), {
    path: '/slots/linkages/0/segments/0/parent'
  })
  assert.throws(() => draw({ ...a, linkages: [] }), { path: '/slots/linkages' })
})
test('静帧与组件使用同一解，挂载和查询分离', () => {
  const api = install({})
  const input = { ...viewport, slots: slots(45) }
  let actual
  api.solve.illustrate(
    {
      texture: () => ({
        commit: (image: unknown) => {
          actual = image
        }
      })
    },
    input,
    undefined,
    renderIllustration
  )
  assert.deepEqual(actual, renderIllustration(composeIllustration(input)))
  assert.equal(api.query.illustrate, undefined)
  assert.throws(() => api.solve.illustrate(null, input, undefined, renderIllustration), { path: '/pixi' })
})

test('装饰沿弯曲侧边按弧长排布，载体和后续结构保持固定', () => {
  const path = {
    id: 'rail',
    count: 1,
    radius: 0,
    startAngle: 0,
    length: 0.38,
    width: 0.1,
    spine: [0, 0.47, 0.36, 0.36],
    finish: 'relief'
  }
  const place = (spacing: string) =>
    solvePartSurface(
      {
        surfaceGroups: [
          path,
          { id: 'pin', attach: { group: 'rail', at: 0, across: 1, until: 1, repeat: 3, spacing }, length: 0.03 }
        ]
      },
      viewport
    )
  const pins = place('arc').filter((p) => p.id.startsWith('pin/'))
  const regular = place('section').filter((p) => p.id.startsWith('pin/'))
  assert.deepEqual(pins[0]!.root, regular[0]!.root)
  assert.deepEqual(pins[2]!.root, regular[2]!.root)
  assert.ok(pins[1]!.root.x < regular[1]!.root.x - 3)
  const points = place('arc').find((p) => p.id.startsWith('rail/'))!.contours[0]!.points
  const edge = points.slice(0, points.length / 2)
  let sum = 0,
    mid = 0
  for (let i = 1; i < edge.length; i++) {
    const [x, y] = edge[i]!,
      [a, b] = edge[i - 1]!
    const d = Math.hypot(x - a, y - b)
    if (pins[1]!.root.x >= a && pins[1]!.root.x <= x) mid = sum + Math.hypot(pins[1]!.root.x - a, pins[1]!.root.y - b)
    sum += d
  }
  assert.ok(Math.abs(mid - sum / 2) < 1e-7)
  assert.throws(() => place('bad'), { path: '/slots/surfaceGroups/1/attach/spacing' })
})

test('逐级裁剪跟随每个投影实例，隐藏的父件也能限制子件着色范围', () => {
  const render = (clip: boolean, tilt: number) =>
    renderIllustration(
      composeIllustration({
        ...viewport,
        slots: {
          surfaceTilt: tilt,
          surfaceGroups: [
            { id: 'rail', count: 2, radius: 0.05, length: 0.25, width: 0.1, profile: [0.5, 0.5], visible: false },
            {
              id: 'panel',
              attach: { group: 'rail', at: 0.1, clip },
              width: 0.18,
              length: 0.35,
              profile: [0.6, 0.6],
              visible: false
            },
            { id: 'paint', attach: { group: 'panel', at: 0, clip }, length: 0.33, width: 0.22, profile: [0.6, 0.6] }
          ]
        }
      })
    ).data
  for (const tilt of [0, 25]) {
    const plain = render(false, tilt),
      clipped = render(true, tilt)
    for (const x of [60, 140]) {
      const at = (y: number) => 4 * (y * 200 + x) + 3
      assert.equal(plain[at(115)], 255)
      assert.equal(clipped[at(115)], 0)
      assert.equal(clipped[at(100)], 255)
    }
  }
})

test('静帧与装配的部件输入保持一致', () => {
  const spec = JSON.parse(readFileSync('components/atoms/part-pattern/manifest.json', 'utf8'))
  assert.deepEqual([...partInputFields].sort(), spec.inputs.map((i: { name: string }) => i.name).sort())
})
test('取景只依赖基础投影，跨画幅后附着、局部色标和遮罩保持对齐', () => {
  const draw = (extra: Record<string, unknown>) =>
    composeIllustration({
      width: 360,
      height: 200,
      slots: {
        surfaceTilt: 19,
        linkages: [{ id: 'arm', root: [0.95, 0.8], segments: [segment('beam', 73)] }],
        surfaceGroups: [
          {
            id: 'post',
            link: { chain: 'arm', segment: 'beam' },
            width: 0.1,
            profile: [0.6, 0.5],
            finish: 'relief',
            radialMaterial: { to: 'warning' }
          },
          { id: 'paint', attach: { group: 'post', at: 0.2, clip: true }, length: 0.1, finish: 'relief', width: 0.05 }
        ],
        ...extra
      }
    })
  const initial = draw({}),
    aligned = draw({ fitPadding: 0.1, fitAlignment: 'right' })
  const src = initial.layers.find((l) => l.id.startsWith('post/'))!,
    dst = aligned.layers.find((l) => l.id.startsWith('post/'))!
  const child = aligned.layers.find((l) => l.id.startsWith('paint/'))!
  const scale = dst.relief!.length / src.relief!.length
  const dx = dst.relief!.root[0] - scale * src.relief!.root[0],
    dy = dst.relief!.root[1] - scale * src.relief!.root[1]
  assert.ok(Math.max(...src.contour.map((p) => p[1])) > 200)
  assert.ok(Math.abs(Math.min(...dst.contour.map((p) => p[1])) - 20) < 1e-7)
  assert.ok(Math.abs(Math.max(...dst.contour.map((p) => p[1])) - 180) < 1e-7)
  const xs = aligned.layers.flatMap((l) => l.contour.map((p) => p[0]))
  const left = Math.min(...xs),
    right = Math.max(...xs)
  assert.ok(Math.abs((left + right) / 2 - (180 + 320 / 6)) < 1e-7)
  assert.ok(left >= 20 && right <= 340)
  assert.deepEqual(child.clips![0], dst.contour)
  assert.equal(dst.materialEllipse!.radius, src.materialEllipse!.radius * scale)
  for (const point of src.contour) {
    const a = src.projection!(...point),
      b = dst.projection!(point[0] * scale + dx, point[1] * scale + dy)
    assert.ok(Math.hypot(b.point[0] - a.point[0] * scale - dx, b.point[1] - a.point[1] * scale - dy) < 1e-6)
    assert.ok(Math.abs(b.depth - a.depth * scale) < 1e-6)
  }
  assert.throws(() => draw({ fitAlignment: 'right' }), { path: '/slots/fitPadding' })
  assert.throws(() => draw({ fitPadding: 0.7 }), { path: '/slots/fitPadding' })
})

test('palette repaint retains fitted projected contours and resolves role colors independently', () => {
  const design = { ...viewport, slots: { ...slots(45, 'round'), fitPadding: 0.12 } }
  const paint = prepareIllustrationPaint(design)
  const base = paint()
  const override = { warning: '#813afe' }
  const changed = paint(override)
  assert.deepEqual(
    renderIllustration(changed),
    renderIllustration(composeIllustration({ ...design, colors: override }))
  )
  assert.notDeepEqual(
    changed.layers.map((layer) => layer.colors),
    base.layers.map((layer) => layer.colors)
  )
  assert.equal(changed.layers.length, base.layers.length)
  for (const [i, layer] of changed.layers.entries()) {
    assert.equal(layer.contour, base.layers[i]!.contour)
    assert.equal(layer.projection, base.layers[i]!.projection)
  }
  assert.deepEqual(paint(), base)
})
