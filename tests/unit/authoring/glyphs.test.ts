import test from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { readGlyphOutlines, shapeGlyphRun } from '../../../packages/engine/authoring/src/typography/glyphs.ts'
import { outlineCoverage } from '../../helpers/outline-coverage.ts'
import { compositeMaterials } from '../../../packages/engine/raster/src/material.ts'

const data = readFileSync(new URL('../../fixtures/fonts/kerning-metrics.woff2', import.meta.url))
const font = { id: 'inter-present', data, digest: createHash('sha256').update(data).digest('hex') }

test('排版保留真实推进量、字形身份、基线和重复求解的一致性', () => {
  const input = { font, text: 'AV', fontSize: 32 }
  const run = shapeGlyphRun(input)
  const line = run.lines[0]!
  // 随仓字体独立可查数据：2048 UPM，glyph A=1、V=21；AV 对字距 -140。
  assert.deepEqual(
    line.glyphs.map((g) => g.gid),
    [1, 21]
  )
  assert.deepEqual(
    line.glyphs.map((g) => g.advance),
    [1273 / 64, 1413 / 64]
  )
  assert.equal(run.baseline, 1984 / 64)
  assert.equal(line.box.w, (1273 + 1413) / 64)
  assert.deepEqual(
    line.glyphs.map((g) => g.cluster),
    [
      { start: 0, end: 1 },
      { start: 1, end: 2 }
    ]
  )
  assert.equal(run.fontDigest, font.digest)
  assert.deepEqual(shapeGlyphRun(input), run)
})

test('窄画幅按已整形的字形分行，并保留原文索引', () => {
  const r = shapeGlyphRun({ font, text: 'AV\nA', fontSize: 32, maxAdvance: 23 })
  assert.deepEqual(
    r.lines.map((l) => l.glyphs.map((g) => g.cluster.start)),
    [[0], [1], [3]]
  )
  assert.equal(r.lines[0]!.glyphs[0]!.advance, 1413 / 64, 'kerning must not cross the line break')
  assert.equal(r.overflow, false)
  assert.ok(r.lines[2]!.box.y > r.lines[1]!.box.y)
  assert.equal(shapeGlyphRun({ font, text: 'A', fontSize: 32, maxAdvance: 10 }).overflow, true)
})

test('缺字体、缺字形和坏字体分别具名拒绝', () => {
  const input = { font, text: 'A', fontSize: 32 }
  assert.throws(() => shapeGlyphRun({ ...input, font: undefined }), /E_AUTHORING_FONT_MISSING/)
  assert.throws(() => shapeGlyphRun({ ...input, text: '\u{10FFFF}' }), /E_AUTHORING_GLYPH_MISSING/)
  assert.throws(
    () => shapeGlyphRun({ ...input, font: { ...font, data: new Uint8Array([1, 2, 3]) } }),
    /E_AUTHORING_SHAPING_FAILED/
  )
})

test('中英混排的连字覆盖两个码位，字重由实际字体而非描边改变', () => {
  const fixture = (style: string) => {
    const data = readFileSync(new URL('../../fixtures/fonts/typography-' + style + '.ttf', import.meta.url))
    return { id: style, digest: createHash('sha256').update(data).digest('hex'), data }
  }
  const text = '中Afi文'
  const regular = shapeGlyphRun({ text, font: fixture('regular'), fontSize: 20 })
  const bold = shapeGlyphRun({ text, font: fixture('bold'), fontSize: 20 })
  assert.deepEqual(
    regular.lines[0]!.glyphs.map((item) => item.gid),
    [8, 2, 7, 9]
  )
  assert.deepEqual(
    regular.lines[0]!.glyphs.map((item) => item.cluster),
    [
      { start: 0, end: 1 },
      { start: 1, end: 2 },
      { start: 2, end: 4 },
      { start: 4, end: 5 }
    ]
  )
  assert.equal(regular.lines[0]!.box.w, 62.6)
  assert.ok(bold.lines[0]!.box.w > regular.lines[0]!.box.w)
  assert.notEqual(regular.fontDigest, bold.fontDigest)
})

test('真实字形轮廓保留内孔方向，并绑定排版时的同一份字体', () => {
  const data = readFileSync(new URL('../../fixtures/fonts/typography-regular.ttf', import.meta.url))
  const font = { id: 'outline', data, digest: createHash('sha256').update(data).digest('hex') }
  const run = shapeGlyphRun({ font, text: 'O', fontSize: 100 })
  const [glyph] = readGlyphOutlines(font, run, 0.1)
  assert.equal(glyph!.fillRule, 'nonzero')
  assert.deepEqual(
    glyph!.contours.map((ring) => ring.points.length),
    [4, 4]
  )
  assert.deepEqual(
    glyph!.contours.map((ring) => ring.orientation),
    [1, -1]
  )
  assert.throws(() => readGlyphOutlines({ ...font, id: 'another-face' }, run, 0.1), /E_AUTHORING_OUTLINE_MISSING/)
})

test('placed outline winding survives translation and unrepresentable geometry is rejected with the glyph index', () => {
  const run = shapeGlyphRun({ font, text: 'A', fontSize: 32 })
  const precise = readGlyphOutlines(font, run, 0.1)
  const glyph = run.lines[0]!.glyphs[0]!
  const [xx, yx, xy, yy] = glyph.transform
  glyph.transform = [xx, yx, xy, yy, 2 ** 40, -(2 ** 40)]
  const translated = readGlyphOutlines(font, run, 0.1)
  assert.deepEqual(
    translated[0]!.contours.map((ring) => ring.orientation),
    precise[0]!.contours.map((ring) => ring.orientation)
  )
  glyph.transform = [xx, yx, xy, yy, Infinity, 0]
  assert.throws(() => readGlyphOutlines(font, run, 0.1), {
    code: 'E_AUTHORING_OUTLINE_MISSING',
    message: /glyph 1.*transform/
  })
  glyph.transform = [xx, yx, xy, yy, Number.MAX_VALUE, Number.MAX_VALUE]
  assert.throws(() => readGlyphOutlines(font, run, 0.1), {
    code: 'E_AUTHORING_OUTLINE_MISSING',
    message: /glyph 1.*contour/
  })
})

test('placed glyph geometry is detached and a changed placement or font bytes cannot reuse stale coverage', () => {
  const fixture = { ...font, data: Uint8Array.from(font.data) }
  const run = shapeGlyphRun({ font: fixture, text: 'A', fontSize: 32 })
  const first = readGlyphOutlines(fixture, run, 0.1)
  const saved = structuredClone(first)
  first[0]!.contours[0]!.points[0] = [-100, -100]
  assert.deepEqual(readGlyphOutlines(fixture, run, 0.1), saved)
  const glyph = run.lines[0]!.glyphs[0]!
  const [xx, yx, xy, yy, tx, ty] = glyph.transform
  glyph.transform = [xx, yx, xy, yy, tx + 32, ty]
  const moved = readGlyphOutlines(fixture, run, 0.1)
  for (const [i, ring] of saved[0]!.contours.entries()) {
    assert.equal(moved[0]!.contours[i]!.orientation, ring.orientation)
    assert.equal(moved[0]!.contours[i]!.points.length, ring.points.length)
    for (const [j, [x, y]] of ring.points.entries()) {
      const [nextX, nextY] = moved[0]!.contours[i]!.points[j]!
      assert.ok(Math.abs(nextX - (x + 32)) < 1e-9)
      assert.ok(Math.abs(nextY - y) < 1e-9)
    }
  }
  fixture.data.fill(0)
  assert.throws(() => readGlyphOutlines(fixture, run, 0.1), /E_AUTHORING_SHAPING_FAILED/)
})

test('the real font counter agrees with a material part opening on the same sample centers', () => {
  const data = readFileSync(new URL('../../fixtures/fonts/typography-regular.ttf', import.meta.url))
  const face = { id: 'outline', data, digest: createHash('sha256').update(data).digest('hex') }
  const run = shapeGlyphRun({ font: face, text: 'O', fontSize: 24 })
  const [glyph] = readGlyphOutlines(face, run, 0.1)
  const outer = glyph!.contours.find((ring) => ring.orientation === 1)!.points
  const hole = glyph!.contours.find((ring) => ring.orientation === -1)!.points
  const left = Math.min(...outer.map(([x]) => x))
  const top = Math.min(...outer.map(([, y]) => y))
  const place = (ring: typeof outer) => ring.map(([x, y]) => [x - left + 1, y - top + 1] as const)
  const contour = place(outer)
  const opening = place(hole)
  const width = Math.ceil(Math.max(...contour.map(([x]) => x))) + 1
  const height = Math.ceil(Math.max(...contour.map(([, y]) => y))) + 1
  const text = outlineCoverage({
    contours: [contour, opening],
    rule: 'nonzero',
    bounds: { x: 0, y: 0, width, height },
    scale: 1,
    budgetBytes: width * height,
    layer: 'glyph',
    outlineError: 0.1
  })
  const part = compositeMaterials({
    width,
    height,
    subsamples: 1,
    layers: [{ contour, openings: [opening], colors: ['#ffffff'] }]
  })
  const alpha = part.data.filter((_, i) => i % 4 === 3)
  assert.deepEqual(Array.from(alpha), Array.from(text.samples))
  const centerX = Math.floor(opening.reduce((sum, [x]) => sum + x, 0) / opening.length)
  const centerY = Math.floor(opening.reduce((sum, [, y]) => sum + y, 0) / opening.length)
  assert.equal(text.samples[centerY * width + centerX], 0)
  assert.ok(text.samples.includes(255))
})

test('Windows 和单独 CR 硬换行不查字形，并保留混合换行后的原文索引', () => {
  const run = shapeGlyphRun({ font, text: 'AV\r\nA\rV\nA\r\n', fontSize: 32, maxAdvance: 23 })
  assert.deepEqual(
    run.lines.map((line) => line.glyphs.map(({ cluster }) => cluster)),
    [
      [{ start: 0, end: 1 }],
      [{ start: 1, end: 2 }],
      [{ start: 4, end: 5 }],
      [{ start: 6, end: 7 }],
      [{ start: 8, end: 9 }],
      []
    ]
  )
  assert.equal(run.overflow, false)
})
