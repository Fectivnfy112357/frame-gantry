import test from 'node:test'
import assert from 'node:assert/strict'
import { sampleTargets } from '../../../packages/engine/authoring/src/geometry/sampling.ts'
import { measuredCoverage } from '../../helpers/outline-coverage.ts'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { readGlyphOutlines, shapeGlyphRun } from '../../../packages/engine/authoring/src/typography/glyphs.ts'

const identity = [1, 0, 0, 1, 0, 0] as const
const common = { unit: 'design', transform: identity } as const
const rect = (x: number, y: number, w: number, h: number) =>
  [
    [x, y],
    [x + w, y],
    [x + w, y + h],
    [x, y + h]
  ] as const

test('弧长采样不按控制点分摊，非均匀路径等距定位', () => {
  const r = sampleTargets({
    ...common,
    count: 3,
    regions: [
      {
        id: 'road',
        kind: 'boundary',
        path: [
          [0, 0],
          [1, 0],
          [9, 0]
        ]
      }
    ]
  })
  assert.deepEqual(
    r.points.map((q) => q.x),
    [1.5, 4.5, 7.5]
  )
  assert.equal(r.unplaced, null)
  assert.deepEqual(r.transform, identity)
})

test('面积份额先取整，再按区域标识补余数，交换输入不改变点位与身份', () => {
  const regions = [
    { id: 'z', kind: 'area', boundary: rect(10, 0, 4, 4), holes: [rect(11, 1, 2, 2)] },
    { id: 'a', kind: 'area', boundary: rect(0, 0, 2, 2) }
  ] as const
  const r = sampleTargets({ ...common, count: 6, regions })
  assert.deepEqual(
    r.regions.map((q) => [q.id, q.area, q.share]),
    [
      ['a', 4, 2],
      ['z', 12, 4]
    ]
  )
  assert.deepEqual(r, sampleTargets({ ...common, count: 6, regions: [...regions].reverse() }))
  assert.ok(r.points.every((p) => p.regionId !== 'z' || !(p.x > 11 && p.x < 13 && p.y > 1 && p.y < 3)))
})

test('最小间距不足和空白文字各自报告未满足，不静默降数量', () => {
  const r = sampleTargets({
    ...common,
    count: 5,
    minSpacing: 20,
    regions: [
      {
        id: 'a',
        kind: 'boundary',
        path: [
          [0, 0],
          [10, 0]
        ]
      }
    ]
  })
  assert.deepEqual(r.unplaced, { requested: 5, placed: 1, reason: 'min-spacing' })
  const bin = readFileSync(new URL('../../fixtures/fonts/typography-regular.ttf', import.meta.url))
  const font = { id: 'test', digest: createHash('sha256').update(bin).digest('hex'), data: bin }
  const run = shapeGlyphRun({ font, text: ' ', fontSize: 16 })
  const outlines = readGlyphOutlines(font, run, 0.1)
  assert.equal(outlines[0]?.contours.length, 0)
  assert.ok(run.lines[0]!.box.w > 0)
  const empty = sampleTargets({ ...common, count: 2, regions: [] })
  assert.deepEqual(empty.unplaced, { requested: 2, placed: 0, reason: 'area' })
})

test('能以同一接口采样带孔轮廓与带误差说明的覆盖，仅使用声明的目标区域', () => {
  const pixel = measuredCoverage({
    width: 2,
    height: 2,
    scale: 2,
    origin: [100, 2],
    samples: new Uint8Array([0, 255, 0, 255]),
    errorNote: 'fixture exact coverage'
  })
  const r = sampleTargets({ ...common, density: 2, regions: [{ id: 'mask', kind: 'coverage', mask: pixel }] })
  assert.equal(r.points.length, 1)
  assert.equal(r.regions[0]?.area, 0.5)
  assert.ok(r.points[0]!.x > 100.5 && r.points[0]!.x < 101)
  assert.deepEqual(r.regions[0]?.boundary, [], 'coverage extent cannot masquerade as a vector boundary')
  const { samples: _, ...provenance } = pixel
  assert.deepEqual(r.regions[0]?.coverage, provenance)
  assert.equal(r.regions[0]?.outline, undefined)
  assert.throws(
    () =>
      sampleTargets({
        ...common,
        count: 1,
        regions: [{ id: 'mask', kind: 'coverage', mask: { ...pixel, errorNote: '' } }]
      }),
    /E_DOMAIN_2D_SAMPLE_INPUT/
  )
  assert.throws(
    () =>
      sampleTargets({
        ...common,
        count: 1,
        regions: [{ id: 'mask', kind: 'coverage', mask: { ...pixel, width: 0.5, height: 8 } }]
      }),
    /E_DOMAIN_2D_SAMPLE_INPUT/
  )
})

test('同一采样器复用图形轮廓、剪纸孔洞和字体形状，未声明的叠字不参与分配', () => {
  const data = readFileSync(new URL('../../fixtures/fonts/typography-regular.ttf', import.meta.url))
  const font = { id: 'paper', data, digest: createHash('sha256').update(data).digest('hex') }
  const [glyph] = readGlyphOutlines(font, shapeGlyphRun({ font, text: 'O', fontSize: 100 }), 0.1)
  const shape = {
    id: 'paper',
    kind: 'area',
    boundary: glyph!.contours[0]!.points,
    holes: [glyph!.contours[1]!.points]
  } as const
  const graphic = {
    id: 'graphic',
    kind: 'area',
    boundary: [
      [200, 0],
      [210, 0],
      [200, 10]
    ]
  } as const
  const result = sampleTargets({ ...common, count: 10, regions: [shape, graphic] })
  assert.deepEqual(
    result.regions.map((r) => [r.id, r.area]),
    [
      ['graphic', 50],
      ['paper', 2060]
    ]
  )
  assert.equal(result.points.length, 10)
  assert.ok(result.points.every((p) => p.regionId === 'paper' && !(p.x > 14 && p.x < 53 && p.y > 22 && p.y < 66)))
  assert.throws(
    () =>
      sampleTargets({
        ...common,
        count: 10,
        regions: [
          shape,
          {
            id: 'edge',
            kind: 'boundary',
            path: [
              [0, 0],
              [2, 2]
            ]
          }
        ]
      }),
    /arc length and area/
  )
})

test('空间索引与逐点最小间距判定一致，含负坐标及极大坐标', () => {
  const offset = 2 ** 45
  const regions = [
    { id: 'a', kind: 'area', boundary: rect(-7, -7, 12, 12) },
    { id: 'b', kind: 'area', boundary: rect(-2, -2, 8, 8) },
    { id: 'c', kind: 'area', boundary: rect(offset, 0, 6, 8) },
    { id: 'd', kind: 'area', boundary: rect(offset + 3, 2, 7, 6) }
  ] as const
  const input = { ...common, regions, count: 800 }
  const unfiltered = sampleTargets(input)
  for (const minSpacing of [0.25, 0.5, 1, 1.25, 3]) {
    const expected: Array<(typeof unfiltered.points)[number]> = []
    for (const point of unfiltered.points) {
      if (!expected.some((q) => Math.hypot(q.x - point.x, q.y - point.y) < minSpacing)) expected.push(point)
    }
    const actual = sampleTargets({ ...input, minSpacing, regions: [...regions].reverse() })
    assert.deepEqual(actual.points, expected)
    assert.deepEqual(actual.regions, unfiltered.regions)
    assert.deepEqual(actual.unplaced, { requested: input.count, placed: expected.length, reason: 'min-spacing' })
  }
})

test('有限的单区域合计溢出时拒绝，不生成空的虚假份额', () => {
  assert.throws(
    () =>
      sampleTargets({
        ...common,
        count: 5,
        regions: ['a', 'b'].map((id) => ({
          id,
          kind: 'boundary',
          path: [
            [0, 0],
            [1e308, 0]
          ]
        }))
      }),
    /combined region measure is not finite/
  )
})
