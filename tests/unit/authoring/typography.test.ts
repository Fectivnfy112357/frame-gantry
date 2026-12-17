import test from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { authoring } from '@framegantry/authoring'
import { readGlyphOutlines, shapeGlyphRun } from '../../../packages/engine/authoring/src/typography/glyphs.ts'

const data = readFileSync(new URL('../../fixtures/fonts/typography-regular.ttf', import.meta.url))
const font = { id: 'regular', data, digest: createHash('sha256').update(data).digest('hex') }

test('UT-AUTHORING-022 度量沿用同一字体排版结果，并拒绝缺字体', () => {
  const run = shapeGlyphRun({ font, text: 'AB', fontSize: 20 })
  assert.deepEqual(authoring['type.metrics']({ run }), {
    width: 24.6,
    height: 20,
    advances: [12, 12.6],
    lineCount: 1,
    fontAssetId: font.id
  })
  assert.throws(() => authoring['type.metrics']({} as never), /E_AUTHORING_FONT_MISSING/)
})

test('UT-AUTHORING-023 返回真实分行及竖排位置，明确报告溢出', () => {
  const run = shapeGlyphRun({ font, text: 'AB中', fontSize: 20, maxAdvance: 22 })
  assert.ok(!authoring['type.layout']({ run, block: { w: 22, h: 61 } }).overflow)
  assert.ok(authoring['type.layout']({ run, block: { w: 22, h: 59 } }).overflow)
  const vertical = shapeGlyphRun({ font, text: '中文', fontSize: 20, maxAdvance: 24, direction: 'vertical' })
  const v = authoring['type.layout']({ run: vertical, block: { w: 60, h: 24 } })
  assert.equal(v.lines.length, 2)
  assert.ok(v.lines[1]!.box.x > v.lines[0]!.box.x)
  assert.throws(() => authoring['type.layout']({ run, block: { w: 0, h: 10 } }), /E_AUTHORING_LAYOUT_BLOCK/)
})

test('UT-AUTHORING-024 字形揭示保留内孔，只按已测轮廓计算面积', () => {
  const outlines = readGlyphOutlines(font, shapeGlyphRun({ font, text: 'O', fontSize: 100 }), 0.1)
  const area = (progress: number) => authoring['type.mask']({ outlines, progress }).area
  assert.equal(area(0), 0)
  assert.equal(area(0.5), 1030)
  assert.equal(area(1), 2060)
  assert.ok(area(0.25) < area(0.5))
  assert.throws(() => area(2), /E_AUTHORING_TYPE_PROGRESS/)
})

test('02 字形覆盖以非零绕组计数，重叠墨迹不挖空或重复加面积', () => {
  type Shape = ReturnType<typeof readGlyphOutlines>[number]
  const ring = (points: Shape['contours'][number]['points']): Shape['contours'][number] => ({
    closed: true,
    orientation: 1,
    points
  })
  // Glyph ink union is a 6×4 rectangle, not a 2-band even/odd fill, nor two 4×4 areas.
  const connected: Shape = {
    gid: 1,
    units: 'design',
    fillRule: 'nonzero',
    contours: [
      ring([
        [0, 0],
        [4, 0],
        [4, 4],
        [0, 4]
      ]),
      ring([
        [2, 0],
        [6, 0],
        [6, 4],
        [2, 4]
      ])
    ]
  }
  const mask = authoring['type.mask']({ outlines: [connected], progress: 0.5 })
  assert.equal(mask.area, 12)
  assert.equal(mask.fullArea, 24)

  // The clip above and this intersecting pair exercise the same scanline
  // rules, including a crossing strictly between the contour vertices.
  const crossing: Shape = {
    ...connected,
    contours: [
      ring([
        [0, 0],
        [8, 0],
        [4, 8]
      ]),
      ring([
        [4, 0],
        [8, 8],
        [0, 8]
      ])
    ]
  }
  assert.equal(authoring['type.mask']({ outlines: [crossing], progress: 1 }).area, 48)
})
