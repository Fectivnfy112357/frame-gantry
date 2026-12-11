import test from 'node:test'
import assert from 'node:assert/strict'
import { authoring } from '@framegantry/authoring'
import { square } from './helpers.ts'

/** typography/ 的 3 个求解成员。 */

test('UT-AUTHORING-022 type.metrics：整数 advance、闭集字体、同参同值', () => {
  const m = authoring['type.metrics']({ text: 'AB', scale: 10, family: 'sans' })
  assert.deepEqual(m.advances, [6, 6])
  assert.equal(m.width, 12)
  assert.equal(m.height, 13)
  assert.equal(m.lineCount, 1)
  assert.deepEqual(authoring['type.metrics']({ text: 'AB', scale: 10, family: 'sans' }), m, '测量确定')
  const wide = authoring['type.metrics']({ text: '中', scale: 10, family: 'cjk' })
  assert.deepEqual(wide.advances, [10], 'CJK 码位按全角')
  assert.throws(() => authoring['type.metrics']({ text: 'x', scale: 0, family: 'sans' }), /E_AUTHORING_TYPE_SCALE/)
  assert.throws(
    () => authoring['type.metrics']({ text: 'x', scale: 10, family: 'comic' as never }),
    /E_AUTHORING_TYPE_FAMILY/
  )
  assert.throws(
    () => authoring['type.metrics']({ text: 'x', scale: 10, family: 'sans', weight: 50 }),
    /E_AUTHORING_TYPE_WEIGHT/
  )
})

test('UT-AUTHORING-023 type.layout：断行、溢出显式报告、竖排', () => {
  const wide = authoring['type.layout']({ text: 'abcdefghij', block: { w: 20, h: 100 } })
  assert.ok(wide.lines.length > 1)
  assert.equal(wide.overflow, false)
  assert.equal(wide.lines.map((l) => l.text).join(''), 'abcdefghij', '断行不丢字')
  const tight = authoring['type.layout']({ text: 'abcdefghij', block: { w: 20, h: 20 } })
  assert.equal(tight.overflow, true)
  const vertical = authoring['type.layout']({ text: '中文', block: { w: 200, h: 200 }, vertical: true })
  assert.equal(vertical.lines.length, 2)
  assert.equal(vertical.lines[1]?.text, '文')
  assert.throws(() => authoring['type.layout']({ text: 'x', block: { w: 0, h: 10 } }), /E_AUTHORING_LAYOUT_BLOCK/)
  assert.throws(
    () => authoring['type.layout']({ text: 'x', block: { w: 10, h: 10 }, leading: 0 }),
    /E_AUTHORING_LAYOUT_LEADING/
  )
})

test('UT-AUTHORING-024 type.mask：揭示面积随 progress 单调、越界具名报错', () => {
  const mask = square(0, 0, 10, 10)
  const half = authoring['type.mask']({ text: 'T', maskPath: mask, progress: 0.5 })
  assert.ok(Math.abs(half.area - 50) < 1e-6)
  assert.equal(authoring['type.mask']({ text: 'T', maskPath: mask, progress: 0 }).area, 0)
  assert.equal(authoring['type.mask']({ text: 'T', maskPath: mask, progress: 1 }).area, 100)
  const quarter = authoring['type.mask']({ text: 'T', maskPath: mask, progress: 0.25 })
  assert.ok((quarter.area as number) < (half.area as number))
  assert.throws(() => authoring['type.mask']({ text: 'T', maskPath: mask, progress: 1.5 }), /E_AUTHORING_TYPE_PROGRESS/)
  assert.throws(() => authoring['type.mask']({ text: 'T', maskPath: [], progress: 0.5 }), /E_AUTHORING_TYPE_MASK_INPUT/)
})
