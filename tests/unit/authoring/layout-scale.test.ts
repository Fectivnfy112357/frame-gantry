import assert from 'node:assert/strict'
import test from 'node:test'
import { solveLayout } from '../../../packages/engine/authoring/src/geometry/layout.ts'
import { scaleSeries } from '../../../packages/engine/authoring/src/geometry/scale.ts'

test('横屏与竖屏保留分数坐标，空间不足以元素身份和需要/可用尺寸报告', () => {
  const items = [
    { id: 'title', w: 90.5, h: 28.5, inset: 3, priority: 3, align: 'start' },
    { id: 'legend', w: 72.5, h: 45.75, inset: 2, priority: 1, align: 'end' }
  ] as const
  const landscape = solveLayout({ container: { x: 0.5, y: 1.25, w: 248, h: 110 }, margin: 10, gap: 8, items })
  assert.deepEqual(landscape.overflow, [])
  assert.deepEqual(landscape.regions[0]!.box, { x: 13.5, y: 14.25, w: 90.5, h: 28.5 })
  const portrait = solveLayout({ container: { x: 0.5, y: 1.25, w: 101, h: 190 }, margin: 10, gap: 8, items })
  assert.deepEqual(portrait.overflow, [{ id: 'title', axis: 'x', needed: 96.5, available: 81 }])
  assert.equal(portrait.regions[0]?.id, 'legend')
  assert.equal(portrait.regions[0]!.box.x, 17)
})

test('图表区分全等、负值、零、缺值，标签重叠明确报告而非改写尺度', () => {
  const out = scaleSeries({ values: [-5, 0, null, 10], range: [100, 0], tickCount: 4, labelExtent: () => 40 })
  assert.equal(out.kind, 'linear')
  assert.deepEqual(out.domain, [-5, 10])
  assert.deepEqual(
    out.values.map((x) => x.kind),
    ['negative', 'zero', 'missing', 'positive']
  )
  assert.equal(out.values[0]?.position, 100)
  assert.equal(out.values[2]?.position, null)
  assert.ok(out.overlaps.length > 0)
  const flat = scaleSeries({ values: [4, 4, null], range: [0, 50], tickCount: 4, labelExtent: () => 5 })
  assert.equal(flat.kind, 'constant')
  assert.equal(flat.ticks.length, 1)
  assert.equal(flat.values[0]?.position, 25)
  assert.equal(scaleSeries({ values: [null], range: [0, 50], tickCount: 4, labelExtent: () => 5 }).kind, 'empty')
})

test('scale admits the finite numeric extremes without NaN or an Infinity tick label', () => {
  const n = Number.MAX_VALUE
  const got = scaleSeries({ values: [-n, null, 0, n], range: [120, 20], tickCount: 5 })
  assert.deepEqual(
    got.values.map((p) => p.position),
    [120, null, 70, 20]
  )
  assert.equal(got.zero, 70)
  assert.deepEqual(
    got.ticks.map((p) => p.position),
    [120, 95, 70, 45, 20]
  )
  assert.ok(got.ticks.every((p) => Number.isFinite(Number(p.text))))
  assert.equal(got.overlaps, null)
  const tiny = scaleSeries({ values: [0, Number.MIN_VALUE], range: [0, 20], tickCount: 4 })
  assert.deepEqual(
    tiny.values.map((p) => p.position),
    [0, 20]
  )
  assert.equal(tiny.ticks.length, 2)
  assert.throws(() => scaleSeries({ values: [Infinity], range: [0, 10], tickCount: 1 }), /E_DOMAIN_2D_SCALE_INPUT/)
})

test('an unrepresentable zero outside a finite data domain does not reject its drawable values', () => {
  const high = Number.MAX_VALUE
  const close = high * (1 - Number.EPSILON)
  const narrow = scaleSeries({ values: [close, high], range: [500, 501], tickCount: 2, labelExtent: () => 10 })
  assert.deepEqual(
    narrow.values.map((point) => point.position),
    [500, 501]
  )
  assert.ok(Number.isFinite(narrow.zero))
  assert.equal(narrow.overlaps.length, 1) // Retains the preexisting typed measured-array shape.
  const invisibleZero = scaleSeries({ values: [close, high], range: [0, high], tickCount: 2 })
  const notMeasured: null = invisibleZero.overlaps
  assert.equal(notMeasured, null)
  assert.equal(invisibleZero.zero, null)
  assert.deepEqual(
    invisibleZero.values.map((point) => point.position),
    [0, high]
  )
})
