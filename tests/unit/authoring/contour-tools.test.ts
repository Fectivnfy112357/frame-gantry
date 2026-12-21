import test from 'node:test'
import assert from 'node:assert/strict'
import { authoring } from '@framegantry/authoring'
import { shapeTools } from '../../../packages/engine/authoring/src/geometry/shape-tools.ts'
import { buildArcLength, arcSegmentAt } from '../../../packages/engine/authoring/src/geometry/arc-length.ts'
import { inRow } from '../../../packages/engine/authoring/src/geometry/illustration-sampling.ts'
import { pointInPoly } from '../../../packages/engine/authoring/src/geometry/geom.ts'
import { measure } from '../../../packages/engine/authoring/src/geometry/brush.ts'
import { signedArea } from '../../../packages/engine/authoring/src/types.ts'
import { polygonContains } from 'd3-polygon'
import { AUTHORING_CATALOG } from '../../../packages/engine/authoring/src/catalog.ts'
import { validateParams } from '../../../packages/engine/authoring/src/spec.ts'

const ring = (...v: [number, number][]) => v.map(([x, y]) => ({ x, y }))
const square = ring([0, 0], [2, 0], [2, 2], [0, 2])

test('归一化回乘不精确的折角保留入出方向，笔尖使用入射法线', () => {
  for (const [x, total] of [
    [7, 25],
    [15, 22]
  ] as const) {
    const points = ring([0, 0], [x, 0], [x, 0], [x, total - x])
    const path = shapeTools.preparePath({ points })
    const s = x / total
    assert.notEqual(s * total, x)
    const bits = new BigUint64Array(new Float64Array([s]).buffer)
    const neighbor = (step: bigint) => new Float64Array(new BigUint64Array([bits[0]! + step]).buffer)[0]!
    const before = neighbor(-1n),
      after = neighbor(1n)
    assert.deepEqual(path.at(s).tangent, { x: 1, y: 0 })
    assert.deepEqual(path.at(s, 'outgoing').tangent, { x: 0, y: 1 })
    assert.deepEqual(path.at(s).position, { x, y: 0 })
    assert.deepEqual(path.at(before, 'outgoing').tangent, { x: 1, y: 0 })
    assert.deepEqual(path.at(after).tangent, { x: 0, y: 1 })
    const stroke = shapeTools.stroke({
      points,
      id: 'angle',
      seed: 23,
      width: 1,
      drawing: 1,
      amplitude: 1,
      spacing: 30,
      progress: s
    })
    assert.equal(stroke.tip.x, x)
    assert.notEqual(stroke.tip.y, 0)
  }
})

test('目录和路径查询共同接受显式张力及细分，拒绝无效曲线参数', () => {
  const spec = AUTHORING_CATALOG['path.at']
  const spline = { points: square, tension: 0.5, segments: 8 }
  const input = { spline, s: 0.4 }
  assert.deepEqual(validateParams(spec.params, input), [])
  assert.deepEqual(
    authoring['path.at'](input),
    authoring['path.at']({ points: authoring['path.spline'](spline).points, s: input.s })
  )
  for (const [patch, code] of [
    [{ tension: 2 }, 'E_AUTHORING_SPLINE_TENSION'],
    [{ segments: 0 }, 'E_AUTHORING_SPLINE_SEGMENTS'],
    [{ segments: 1.5 }, 'E_AUTHORING_SPLINE_SEGMENTS']
  ] as const) {
    const bad = { ...input, spline: { ...spline, ...patch } }
    assert.ok(validateParams(spec.params, bad).length)
    assert.ok(spec.errors.includes(code))
    assert.throws(() => authoring['path.at'](bad), { code })
  }
})

test('共线曲线仍保留越过端点的回折长度', () => {
  const path = authoring['form.path']({
    cmds: [
      ['M', 0, 0],
      ['C', 12, 0, -10, 0, 2, 0]
    ],
    tolerance: 0.01
  })
  assert.deepEqual(path.points[0], { x: 0, y: 0 })
  assert.deepEqual(path.points.at(-1), { x: 2, y: 0 })
  assert.ok(path.points.some((p) => p.x > 2))
  assert.ok(path.points.some((p) => p.x < 0))
  const dense = authoring['form.path']({
    bezier: {
      points: [
        { x: 0, y: 0 },
        { x: 12, y: 0 },
        { x: -10, y: 0 },
        { x: 2, y: 0 }
      ],
      segments: 2048
    }
  })
  assert.ok(Math.abs(path.arcLength - dense.arcLength) < 0.04)
})
const concave = ring([0, 0], [6, 0], [6, 6], [4, 6], [4, 2], [2, 2], [2, 6], [0, 6])

test('远离原点的正反向偏移保持扩张方向、描边和带状面积', () => {
  for (const origin of [0, 1e9]) {
    for (const size of [2, 10]) {
      const points = square.map(({ x, y }) => ({ x: origin + (x * size) / 2, y: origin + (y * size) / 2 }))
      for (const path of [points, [...points].reverse()]) {
        const result = authoring['form.offset']({ path, delta: 1 })
        assert.equal(result.meta.area, (size + 2) ** 2)
        assert.equal(Math.min(...result.polygons[0]!.map((p) => p.x)), origin - 1)
        assert.equal(authoring['form.offset']({ path, width: 1, role: 'ink' }).meta.area, 4 * size)
      }
      assert.equal(authoring['form.offset']({ path: points.slice(0, 2), widths: [1, 1] }).meta.area, 2 * size)
    }
  }
})

test('单环度量在远离原点时保留面积和质心，重复闭合与反向不变', () => {
  for (const offset of [0, 1e9])
    for (const source of [square, [...square, square[0]!].reverse()]) {
      const path = source.map((p) => ({ x: p.x + offset, y: p.y - offset }))
      const result = authoring['form.measure']({ path })
      assert.deepEqual(result, {
        area: 4,
        perimeter: 8,
        centroid: { x: 1 + offset, y: 1 - offset },
        bbox: { x: offset, y: 0 - offset, w: 2, h: 2 }
      })
    }
  assert.equal(authoring['form.measure']({ path: concave }).area, 28)
  assert.equal(authoring['form.measure']({ path: [square[0]!, { x: 1e-13, y: 0 }, ...square.slice(1)] }).area, 4)
  assert.throws(() => authoring['form.measure']({ path: ring([0, 0], [1, 1], [2, 2]) }), /MEASURE_DEGENERATE/)
  assert.throws(() => authoring['form.measure']({ path: ring([0, 0], [NaN, 1], [2, 2]) }), /MEASURE_INPUT/)
})

test('含边界的点查询在容差外与奇偶判定一致', () => {
  const tuples = concave.map(({ x, y }): [number, number] => [x, y])
  for (const p of ring([0, 0], [0, 2], [-0.5e-9, 1], [2, 4], [3, 2])) assert.ok(pointInPoly(p, concave))
  for (const p of ring([1, 1], [1, 2], [-2e-9, 1], [3, 5], [3, 2 + 2e-9], [5, 4], [7, 2]))
    assert.equal(pointInPoly(p, concave), polygonContains(tuples, [p.x, p.y]))
  assert.equal(pointInPoly({ x: 3, y: 3 }, concave), false)
})

test('保留既有偏移的接头策略、带状半宽与显式错误', () => {
  for (const path of [square, [...square].reverse()]) {
    const a = authoring['form.offset']({ path, join: 'round', delta: 1, miterLimit: 1 })
    assert.equal(a.polygons[0]!.length, 4)
    assert.equal(a.meta.area, 16)
  }
  const spike = ring([0, 0], [10, 0], [0, 1])
  assert.equal(authoring['form.offset']({ path: spike, join: 'miter', delta: 1, miterLimit: 1 }).polygons[0]!.length, 5)
  assert.deepEqual(authoring['form.offset']({ path: spike, widths: [1, 2, 3] }).meta.widths, [1, 2, 3])
  assert.throws(() => authoring['form.offset']({ path: square, delta: 1, miterLimit: 0 }), /OFFSET_MITER/)
})

test('零长段不吞掉入射、出射和端点。区间二分与线性枚举一致', () => {
  const lengths = [0, 2, 0, 3, 0]
  const table = buildArcLength(5, (i) => lengths[i]!)!
  assert.equal(arcSegmentAt(table, 2).index, 1)
  assert.equal(arcSegmentAt(table, 2, 'outgoing').index, 3)
  assert.equal(arcSegmentAt(table, 5, 'outgoing').index, 3)
  assert.equal(
    buildArcLength(0x80000001, () => 1),
    undefined
  )
  const spans = [
    [0, 1],
    [1, 2],
    [2, 2],
    [3, 4],
    [9, 10]
  ] as const
  for (let i = -10; i < 512; i++) {
    const x = i / 41
    assert.equal(
      inRow(spans, x),
      spans.some(([lo, hi]) => x >= lo && x < hi)
    )
  }
  assert.equal(inRow([], 0), false)
  const line = measure([
    [0, 0],
    [0, 0],
    [2, 0],
    [2, 0],
    [2, 3],
    [2, 3]
  ])
  assert.deepEqual(line.at(0.4), [2, 0])
  assert.deepEqual(line.at(1), [2, 3])
})

test('显式张力按实际绘制曲线取样，预备表复用且与后续输入修改隔离', () => {
  const points = ring([0, 0], [2, 0], [2, 3], [5, 3])
  const path = shapeTools.preparePath({ spline: { points } })
  assert.equal(path.length, 8)
  assert.deepEqual(path.at(0.25).tangent, { x: 1, y: 0 })
  assert.deepEqual(path.at(0.25, 'outgoing').tangent, { x: 0, y: 1 })
  for (const tension of [0, 0.5, 1]) {
    const spline = { points, tension, segments: 8 }
    const geometry = authoring['path.spline'](spline)
    for (const s of [0, 0.1, 0.4, 0.95, 1]) {
      const query = authoring['path.at']({ spline, s })
      assert.deepEqual(query, authoring['path.at']({ points: geometry.points, s }))
    }
    if (tension !== 1) assert.ok(geometry.arcLength > 8)
  }
  const closed = shapeTools.preparePath({ spline: { points: square, closed: true } })
  assert.deepEqual(closed.at(1, 'outgoing').tangent, closed.at(0).tangent)
  points[0]!.x = 42
  assert.equal(path.at(0).position.x, 0)
  assert.throws(() => path.at(NaN), /PATH_S/)
  assert.throws(() => shapeTools.preparePath({ points: ring([0, NaN], [1, 1]) }), /PATH_INPUT/)
  assert.throws(() => shapeTools.preparePath({ spline: { points, tension: 0.5, segments: 1e12 } }), /SPLINE_SEGMENTS/)
})

test('按最终轮廓评估孔数、覆盖面积和双向误差，贴格造成细孔坍塌时拒绝', () => {
  const hole = ring([0.3, 0.3], [0.4, 0.3], [0.4, 0.4], [0.3, 0.4])
  const exact = shapeTools.fitContours([square, hole], { maxError: 0 })
  assert.deepEqual(exact.holesPerComponent, [1])
  assert.equal(exact.areaChange, 0)
  assert.equal(exact.errorBound, 0)
  assert.throws(() => shapeTools.fitContours([square, hole], { cell: 1 }), /SNAP_DEGENERATE|CONTOUR_FIT/)
  assert.throws(() => shapeTools.fitContours([square], { cell: Number.MIN_VALUE }), /SNAP_CELL/)
  assert.throws(() => shapeTools.fitContours([concave], { tension: 0.5, maxError: 0.01 }), /CONTOUR_FIT/)
  const fitted = shapeTools.fitContours([concave], { maxAnchors: 7 })
  assert.ok(fitted.anchors[0]!.length <= 7)
  assert.ok(fitted.forward > 0 && fitted.reverse > 0)
})

test('不同点密度、起点及绕向不扭转。明确配对、锚点和收孔位置', () => {
  const shifted = ring([2, 2], [2, 1], [2, 0], [0, 0], [0, 2])
  const tween = shapeTools.prepareMorph([{ from: square, to: shifted, count: 8 }])
  assert.deepEqual(tween(0), tween(0.5))
  assert.deepEqual(tween(0), tween(1))
  const second = square.map((p) => ({ x: p.x + 4, y: p.y }))
  const outer = ring([-1, -1], [7, -1], [7, 3], [-1, 3])
  const paired = shapeTools.prepareMorph([
    { from: outer, to: outer },
    { from: square, to: square, hole: true, anchor: [1, 2] },
    { from: second, to: [], hole: true, collapse: { x: 5, y: 1 } }
  ])
  assert.deepEqual(paired(0)[1]![0], square[1])
  assert.deepEqual(paired(1)[1]![0], square[2])
  assert.ok(signedArea(paired(0)[1]!) < 0)
  assert.ok(paired(1)[2]!.every((p) => p.x === 5 && p.y === 1))
  assert.throws(() => shapeTools.prepareMorph([{ from: square, to: [] }]), /MORPH/)
  assert.throws(() => shapeTools.prepareMorph([{ from: square, to: square, anchor: [0, 4] }]), /MORPH/)
  assert.throws(() => tween(-1), /MORPH/)
})

test('重画只由对象与绘制序号决定，屏幕宽度随缩放补偿', () => {
  const input = {
    points: ring([0, 0], [8, 0]),
    id: 'edge',
    seed: 5,
    drawing: 3,
    width: 2,
    spacing: 1,
    amplitude: 1,
    progress: 0.75,
    space: 'screen' as const
  }
  const draw = shapeTools.prepareStroke(input)
  const a = shapeTools.stroke(input)
  const copy = input.points[1]!.x
  input.points[1]!.x = 12
  assert.deepEqual(draw({ drawing: 3, progress: 0.75 }), a)
  input.points[1]!.x = copy
  assert.throws(() => draw({ drawing: 2, zoom: 0 }), /STROKE/)
  assert.equal(a.tip.x, 6)
  assert.deepEqual(a.tip, a.points.at(-1))
  const b = shapeTools.stroke({ ...input, zoom: 2 })
  assert.equal(a.width, b.width * 2)
  assert.equal(a.tip.y, b.tip.y * 2)
  assert.notDeepEqual(shapeTools.stroke({ ...input, drawing: 7 }), a)
  shapeTools.stroke({ ...input, id: 'other' })
  assert.deepEqual(shapeTools.stroke({ ...input, points: ring([0, 0], [1, 0], [5, 0], [8, 0]) }), a)
  assert.throws(() => shapeTools.stroke({ ...input, spacing: 0 }), /STROKE/)
})

test('笔尖越过直角时沿已经扰动的同一条线段推进', () => {
  const draw = shapeTools.prepareStroke({
    points: ring([0, 0], [4, 0], [4, 4]),
    seed: 5,
    id: 'edge',
    amplitude: 1,
    spacing: 2,
    width: 2
  })
  const tip = (progress: number) => draw({ drawing: 3, progress }).tip
  const a = tip(0.5),
    b = tip(0.75)
  assert.deepEqual(tip(0.625), { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 })
  assert.ok(Math.abs(tip(0.500001).x - a.x) < 1e-5)
})
