import test from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { sampleTargets } from '../../../packages/engine/authoring/src/geometry/sampling.ts'
import { prepareTypography } from '../../../packages/engine/authoring/src/typography/prepare.ts'
import { typeMask } from '../../../packages/engine/authoring/src/typography/type.ts'

type Point = readonly [number, number]
type Ring = readonly Point[]
const transform = [1.5, 0, 0, -1.5, 10, 140] as const

function winding(rings: readonly Ring[], x: number, y: number) {
  // Independent geometric check of sample containment, not the slab solver.
  let result = 0
  for (const ring of rings) {
    for (let i = 0; i < ring.length; i++) {
      const [ax, ay] = ring[i]!
      const [bx, by] = ring[(i + 1) % ring.length]!
      const left = (bx - ax) * (y - ay) - (by - ay) * (x - ax)
      if (ay <= y && by > y && left > 0) result++
      if (ay > y && by <= y && left < 0) result--
    }
  }
  return result
}

const font = (path: string) => {
  const data = readFileSync(new URL(path, import.meta.url))
  return { id: 'registered-face', digest: createHash('sha256').update(data).digest('hex'), data }
}

test('在同次字形准备上取点，保留真实内孔、离散字形块和同字跨行身份', () => {
  const input = {
    text: 'i O\nO',
    fontSize: 100,
    contourTolerance: 0.1,
    font: font('../../../components/themes/font-present/assets/inter-present.woff2'),
    targets: { count: 1000, transform }
  } as const
  const result = prepareTypography(input)
  const { targets, outlines } = result
  assert.ok(targets)
  const {
    run: onlyLayout,
    outlines: onlyOutlines,
    targets: absent
  } = prepareTypography({ ...input, targets: undefined })
  assert.deepEqual(result.run, onlyLayout)
  assert.deepEqual(outlines, onlyOutlines)
  assert.equal(absent, undefined)
  assert.equal(targets.unit, 'design')
  assert.deepEqual(targets.transform, transform)
  assert.equal(targets.points.length, 1000)
  assert.equal(targets.unplaced, null)
  assert.equal(targets.regions.length, 3, 'blank has no painted target region')
  assert.equal(new Set(targets.points.map(({ pointId }) => pointId)).size, 1000)
  assert.deepEqual(prepareTypography(input), result)

  const glyphs = result.run.lines.flatMap(({ glyphs }) => glyphs)
  for (const [index, outline] of outlines.entries()) {
    if (!outline.contours.length) continue
    const { cluster, gid } = glyphs[index]!
    const id = JSON.stringify([input.font.id, input.font.digest, cluster.start, cluster.end, gid])
    const region: (typeof targets.regions)[number] = targets.regions.find((value) => value.id === id)!
    const rings = outline.contours.map(({ points }) => points)
    assert.deepEqual(region.outline, { rings, fillRule: 'nonzero' })
    assert.ok(Math.abs(region.area - typeMask({ outlines: [outline], progress: 1 }).fullArea) < 1e-9)
    const points = targets.points.filter(({ regionId }) => regionId === id)
    assert.ok(points.length > 20)
    assert.ok(points.every(({ x, y }) => winding(rings, x, y) !== 0))
    const hole = outline.contours.find(({ orientation }) => orientation === -1)
    if (hole) {
      assert.ok(points.every(({ x, y }) => winding([hole.points], x, y) === 0))
    } else {
      // The real i has a detached dot and stem; both must receive points.
      assert.equal(rings.length, 2)
      for (const ring of rings) assert.ok(points.some(({ x, y }) => winding([ring], x, y) !== 0))
    }
  }
})

test('字体版本和连字范围进入区域身份，空白不退化为几何围盒', () => {
  const input = {
    text: 'Ofi',
    fontSize: 80,
    contourTolerance: 0.1,
    targets: { count: 17, transform }
  } as const
  const regular = font('../../fixtures/fonts/typography-regular.ttf')
  const bold = font('../../fixtures/fonts/typography-bold.ttf')
  const a = prepareTypography({ ...input, font: regular })
  const b = prepareTypography({ ...input, font: bold })
  assert.equal(a.targets!.regions.length, 2, 'fi uses one ligature region')
  assert.equal(b.targets!.regions.length, 2)
  assert.notDeepEqual(
    a.targets!.regions.map(({ area }) => area),
    b.targets!.regions.map(({ area }) => area)
  )
  assert.ok(a.targets!.regions.every((region) => !b.targets!.regions.some(({ id }) => id === region.id)))
  const blank = prepareTypography({ ...input, font: regular, text: '  ' })
  assert.ok(blank.run.lines[0]!.box.w > 0)
  assert.deepEqual(blank.targets!.unplaced, { requested: 17, placed: 0, reason: 'area' })
  assert.throws(() => prepareTypography({ ...input, font: regular, text: '\u{10FFFF}' }), /E_AUTHORING_GLYPH_MISSING/)
})

test('带有相交边的多个轮廓按非零填充共享面积，不把交织部分错算成孔', () => {
  const a: Ring = [
    [0, 0],
    [8, 0],
    [0, 8]
  ]
  const b: Ring = [
    [0, 0],
    [8, 8],
    [0, 8]
  ]
  const result = sampleTargets({
    regions: [{ id: 'crossed outline', kind: 'outline', rings: [a, b], fillRule: 'nonzero' }],
    unit: 'design',
    transform,
    count: 48
  })
  assert.equal(result.regions[0]!.area, 48)
  assert.equal(result.points.length, 48)
  assert.ok(result.points.every(({ x, y }) => winding([a, b], x, y) !== 0))
  assert.ok(result.points.some(({ x, y }) => winding([a, b], x, y) === 2))
})

test('刚好交在区域积分分界的目标不会落进离散轮廓之间', () => {
  const a: Ring = [
    [0, 0],
    [2, 0],
    [0, 2]
  ]
  const b: Ring = [
    [4, 4],
    [6, 6],
    [4, 6]
  ]
  const { points, regions } = sampleTargets({
    regions: [{ id: 'separated arcs', kind: 'outline', rings: [a, b], fillRule: 'nonzero' }],
    count: 1,
    unit: 'design',
    transform
  })
  assert.equal(regions[0]!.area, 4)
  assert.equal(points.length, 1)
  assert.ok(winding([b], points[0]!.x, points[0]!.y) !== 0)
})
