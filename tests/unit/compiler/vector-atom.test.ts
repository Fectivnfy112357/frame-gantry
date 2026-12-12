import assert from 'node:assert/strict'
import { test } from 'node:test'
import * as mod from '../../../packages/engine/compiler/src/adapters/vector-atom.ts'

const square = [
  [0, 0],
  [10, 0],
  [10, 10],
  [0, 10]
] as const
const hole = [
  [3, 3],
  [7, 3],
  [7, 7],
  [3, 7]
] as const

test('UT-QP1-01 闭路径产出洞及裁剪，开放轮廓拒绝填充', () => {
  const shape = mod.pathAtom({ contours: [square, hole], closed: true, fill: '#ffffff' })
  const svg = mod.renderVectorAtoms(12, 12, [shape], [1, 1, 8, 8])
  assert.match(svg, /d="M0 0L10 0L10 10L0 10ZM3 3L7 3L7 7L3 7Z"/)
  assert.match(svg, /fill-rule="evenodd"/)
  assert.match(svg, /<clipPath[^>]*><rect x="1" y="1" width="8" height="8"/)
  assert.throws(() => mod.pathAtom({ contours: [square], closed: false, fill: '#ffffff' }), /E_VECTOR_OPEN_FILL/)
})

test('UT-QP1-02 圆环保半径；弧以外环入内环反向；拒绝非法半径', () => {
  const svg = mod.renderVectorAtoms(30, 30, [
    mod.annularAtom({ center: [12, 12], radius: 8, inner: 4, start: 0, sweep: 180, fill: '#ffffff' })
  ])
  assert.match(svg, /M20 12A8 8 0 0 1 4 12L8 12A4 4 0 0 0 16 12Z/)
  assert.throws(
    () => mod.annularAtom({ center: [0, 0], radius: 8, inner: 8, sweep: 360, fill: '#ffffff' }),
    /E_VECTOR_ARC/
  )
})

test('UT-QP1-03 开线只描边，宽度、虚线、连接和端帽可辨', () => {
  const line = mod.pathAtom({
    contours: [
      [
        [1, 1],
        [6, 1],
        [6, 5]
      ]
    ],
    closed: false,
    stroke: { color: '#abcdef', width: 3, dash: [2, 4], cap: 'round', join: 'bevel' }
  })
  const svg = mod.renderVectorAtoms(12, 12, [line])
  assert.match(
    svg,
    /fill="none".*stroke="#abcdef".*stroke-width="3".*stroke-dasharray="2 4".*stroke-linecap="round".*stroke-linejoin="bevel"/
  )
  assert.throws(
    () => mod.pathAtom({ contours: [square], closed: true, stroke: { color: '#abcdef', width: 1, dash: [0, 0] } }),
    /E_VECTOR_STROKE/
  )
})

test('UT-QP1-04 线性和径向色标分离，透明和硬色阶不暗改', () => {
  const stops = [
    { at: 0, color: '#000000', opacity: 0 },
    { at: 0.5, color: '#ffffff' },
    { at: 0.5, color: '#ff0000' },
    { at: 1, color: '#ff0000' }
  ]
  const linear = mod.pathAtom({
    contours: [square],
    closed: true,
    fill: { kind: 'linear', from: [0, 0], to: [10, 0], stops }
  })
  const radial = mod.pathAtom({
    contours: [hole],
    closed: true,
    fill: { kind: 'radial', center: [5, 5], radius: 3, stops }
  })
  const svg = mod.renderVectorAtoms(12, 12, [linear, radial])
  assert.match(svg, /linearGradient id="vp-g0" gradientUnits="userSpaceOnUse"/)
  assert.match(svg, /radialGradient id="vp-g1" gradientUnits="userSpaceOnUse"/)
  assert.match(svg, /offset="0" stop-color="#000000" stop-opacity="0"/)
  assert.ok(svg.includes('<stop offset="0.5" stop-color="#ffffff"/><stop offset="0.5" stop-color="#ff0000"/>'))
  assert.throws(
    () =>
      mod.pathAtom({
        contours: [square],
        closed: true,
        fill: { kind: 'linear', from: [0, 0], to: [10, 0], stops: [...stops].reverse() }
      }),
    /E_VECTOR_STOP/
  )
})

test('UT-QP1-05 同一面板横转竖只改容器，圆比例与固定停留不变', async () => {
  const m = await import('../../../packages/engine/authoring/src/geometry/relative-panel.ts')
  const clock = await import('../../../packages/engine/det/src/retime.ts')
  assert.deepEqual(m.containPanel([640, 360], [320, 180], 0), { scale: 2, bounds: [0, 0, 640, 360] })
  assert.deepEqual(m.containPanel([360, 640], [320, 180], 0), { scale: 1.125, bounds: [0, 218.75, 360, 202.5] })
  assert.throws(() => m.containPanel([10, 10], [320, 180], 5), /E_PANEL_FIT/)
  const a = { fps: 30, frames: 180, holdSeconds: 1 } as const
  const b = { ...a, frames: 300 }
  assert.deepEqual(
    [clock.motionPhase(a, 30), clock.motionPhase(b, 30), clock.motionPhase(a, 179), clock.motionPhase(b, 299)],
    [0, 0, 1, 1]
  )
  assert.deepEqual(
    [clock.motionPhase(a, 110), clock.motionPhase(a, 3), clock.motionPhase(a, 110)],
    [80 / 149, 0, 80 / 149]
  )
  assert.throws(() => clock.motionPhase({ ...a, frames: 30 }, 0), /E_RETIME_RANGE/)
})

test('UT-QP1-06 线簇共享同轨和边界，超预算拒绝而不截掉远端', async () => {
  const m = await import('../../../packages/engine/compiler/src/adapters/vector-lanes.ts')
  const s = {
    bounds: [0, 0, 100, 40],
    density: 0.1,
    amplitude: 2,
    phase: 0.25,
    segments: 5,
    budget: 26,
    core: '#ffffff',
    glow: '#4466cc55',
    width: 2
  } as const
  const a = m.laneAtoms(s)
  assert.equal(a.count, 4)
  assert.equal(a.atoms.length, 8)
  assert.equal(
    mod.renderVectorAtoms(100, 40, a.atoms, s.bounds),
    mod.renderVectorAtoms(100, 40, m.laneAtoms(s).atoms, s.bounds)
  )
  assert.throws(() => m.laneAtoms({ ...s, budget: 23 }), /E_VECTOR_BUDGET/)
  assert.throws(() => m.laneAtoms({ ...s, density: -0.1 }), /E_VECTOR_LANES/)
})

test('UT-QP1-07 固定字库给出真实夹具轮廓，缺字拒绝且竖向布局不换系统字体', async () => {
  const { layoutGlyphCells } = await import('../../../packages/engine/authoring/src/typography/glyph-cells.ts')
  const font = {
    id: 'synthetic-v1',
    glyphs: {
      A: {
        advance: 3,
        cells: [
          [0, 0],
          [1, 1]
        ]
      },
      界: { advance: 2, cells: [[0, 0]] }
    }
  } as const
  const input = {
    fonts: [font],
    fontId: 'synthetic-v1',
    text: 'A界',
    origin: [1, 2],
    size: 2,
    direction: 'vertical',
    maxAdvance: 10
  } as const
  assert.deepEqual(layoutGlyphCells(input), {
    cells: [
      [1, 2, 2, 2],
      [3, 4, 2, 2],
      [1, 8, 2, 2]
    ],
    advance: 10
  })
  assert.throws(() => layoutGlyphCells({ ...input, text: 'A?' }), /E_GLYPH_MISSING/)
  assert.throws(() => layoutGlyphCells({ ...input, maxAdvance: 9 }), /E_GLYPH_OVERFLOW/)
  assert.throws(() => layoutGlyphCells({ ...input, fontId: 'unavailable' }), /E_FONT_MISSING/)
})

test('UT-QP1-08 绘制只接受引擎生成的原子值', () => {
  assert.throws(() => mod.renderVectorAtoms(12, 12, [{ kind: 'vector-atom' }]), /E_VECTOR_ATOM/)
})
