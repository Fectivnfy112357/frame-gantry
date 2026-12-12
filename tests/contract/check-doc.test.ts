import { checkDoc } from '@framegantry/sdk'
import test from 'node:test'
import assert from 'node:assert/strict'
import { SdkError, defineFigureDoc, defineRasterChainDoc, defineShapeDoc, defineTypeDoc } from '@framegantry/schema'

/**
 * CT-CHECKDOC：装配文档的闭包预检（§4.3 C6）。
 *
 * 判据：六类非法文档在**不起浏览器**的前提下被拒，每条给具名错误 + JSON 指针；
 * 四类合法文档全过；define*Doc 的错误形态与 defineProject 同构（E_<KIND>_DOC_SHAPE + 指针）。
 */

const CLOSED_TRIANGLE = [
  { x: 0, y: 0 },
  { x: 10, y: 0 },
  { x: 0, y: 10 },
  { x: 0, y: 0 }
]

const legalShape = () => ({
  kind: 'shape' as const,
  id: 'shape.hero',
  levels: 4,
  parts: [{ id: 'body', contour: CLOSED_TRIANGLE.map((p) => ({ ...p })), tone: [0.2, 0.8] }],
  layers: [{ order: 0, parts: ['body'] }]
})

const legalFigure = () => ({
  kind: 'figure' as const,
  id: 'figure.hero',
  shapes: ['shape.hero'],
  parts: [{ id: 'torso', shape: 'shape.hero', layer: 0 }],
  layers: [{ order: 0, parts: ['torso'] }]
})

const legalType = () => ({
  kind: 'type' as const,
  id: 'type.hero',
  text: 'HELLO',
  font: { family: 'sans', weight: 700 },
  size: 48,
  levels: 3,
  ramp: [0.1, 0.9]
})

const legalChain = () => ({
  kind: 'raster-chain' as const,
  id: 'chain.poster',
  palette: 'ink-paper',
  ops: [
    { op: 'threshold' as const, levels: 2 },
    { op: 'quantize' as const, palette: 'ink-paper' },
    { op: 'dither' as const, matrix: 4 as const, strength: 1 }
  ]
})

test('CT-CHECKDOC-01 四类合法文档全部通过，kind 原样返回', () => {
  const cases: Array<[unknown, string]> = [
    [legalShape(), 'shape'],
    [legalFigure(), 'figure'],
    [legalType(), 'type'],
    [legalChain(), 'raster-chain']
  ]
  for (const [doc, kind] of cases) {
    const r = checkDoc(doc)
    assert.equal(r.ok, true, kind + ' must pass: ' + JSON.stringify(!r.ok ? r.errors : null))
    if (r.ok) assert.equal(r.kind, kind)
  }
})

test('CT-CHECKDOC-02 未闭合轮廓被拒（E_DOC_CONTOUR_OPEN + 指针）', () => {
  const doc = legalShape()
  doc.parts[0]!.contour = [
    { x: 0, y: 0 },
    { x: 10, y: 0 },
    { x: 0, y: 10 }
  ]
  const r = checkDoc(doc)
  assert.equal(r.ok, false)
  if (!r.ok) {
    const hit = r.errors.find((e) => e.code === 'E_DOC_CONTOUR_OPEN')
    assert.ok(hit, JSON.stringify(r.errors))
    assert.equal(hit!.path, '/parts/0/contour')
  }
})

test('CT-CHECKDOC-03 色阶超声明被拒（E_DOC_RAMP_LENGTH）', () => {
  const shape = legalShape()
  shape.parts[0]!.tone = [0, 0.2, 0.4, 0.6, 0.8]
  const a = checkDoc(shape)
  assert.equal(a.ok, false)
  if (!a.ok) assert.equal(a.errors[0]!.code, 'E_DOC_RAMP_LENGTH')
  const type = legalType()
  type.ramp = [0, 0.25, 0.5, 0.75, 1]
  const b = checkDoc(type)
  assert.equal(b.ok, false)
  if (!b.ok) {
    assert.equal(b.errors[0]!.code, 'E_DOC_RAMP_LENGTH')
    assert.equal(b.errors[0]!.path, '/ramp')
  }
})

test('CT-CHECKDOC-04 悬空部件被拒（E_DOC_DANGLING：层引用与图形引用各一条）', () => {
  const shape = legalShape()
  shape.layers = [{ order: 0, parts: ['ghost'] }]
  const a = checkDoc(shape)
  assert.equal(a.ok, false)
  if (!a.ok) {
    assert.equal(a.errors[0]!.code, 'E_DOC_DANGLING')
    assert.equal(a.errors[0]!.path, '/layers/0/parts/0')
  }
  const figure = legalFigure()
  figure.parts[0]!.shape = 'shape.missing'
  const b = checkDoc(figure)
  assert.equal(b.ok, false)
  if (!b.ok) {
    assert.equal(b.errors[0]!.code, 'E_DOC_DANGLING')
    assert.equal(b.errors[0]!.path, '/parts/0/shape')
  }
})

test('CT-CHECKDOC-05 层序重复被拒（E_DOC_LAYER_DUP）', () => {
  const doc = legalShape()
  doc.layers = [
    { order: 0, parts: ['body'] },
    { order: 0, parts: ['body'] }
  ]
  const r = checkDoc(doc)
  assert.equal(r.ok, false)
  if (!r.ok) {
    assert.equal(r.errors[0]!.code, 'E_DOC_LAYER_DUP')
    assert.equal(r.errors[0]!.path, '/layers/1/order')
  }
})

/** 给首件加「声明的弧长」：用手写法而不是就地赋值，是因为字面量类型里没有该可选字段。 */
function withArcLength(doc: ReturnType<typeof legalShape>, arcLength: number) {
  return { ...doc, parts: doc.parts.map((p, i) => (i === 0 ? { ...p, arcLength } : p)) }
}

test('CT-CHECKDOC-06 弧长越界被拒（E_DOC_ARC_LENGTH），在容差内则通过', () => {
  assert.equal(checkDoc(withArcLength(legalShape(), 34.1421)).ok, true, 'within tolerance must pass')
  const r = checkDoc(withArcLength(legalShape(), 50))
  assert.equal(r.ok, false)
  if (!r.ok) {
    assert.equal(r.errors[0]!.code, 'E_DOC_ARC_LENGTH')
    assert.equal(r.errors[0]!.path, '/parts/0/arcLength')
  }
})

test('CT-CHECKDOC-07 往返丢字段被拒（E_DOC_ROUNDTRIP：Infinity 之类的非 JSON 值）', () => {
  const doc = legalShape()
  doc.parts[0]!.contour[1] = { x: Number.POSITIVE_INFINITY, y: 0 }
  doc.parts[0]!.contour[3] = { x: 0, y: 0 }
  const r = checkDoc(doc)
  assert.equal(r.ok, false)
  if (!r.ok) {
    const hit = r.errors.find((e) => e.code === 'E_DOC_ROUNDTRIP')
    assert.ok(hit, JSON.stringify(r.errors))
    assert.equal(hit!.path, '/parts/0/contour/1/x')
  }
})

test('CT-CHECKDOC-08 结构错误与未知 kind 都给指针；define*Doc 与 defineProject 同构', () => {
  const bad = checkDoc({ kind: 'shape', id: 'x', parts: [], layers: [] })
  assert.equal(bad.ok, false)
  if (!bad.ok) {
    assert.equal(bad.errors[0]!.code, 'E_DOC_SHAPE')
    assert.equal(bad.errors[0]!.path, '/parts')
  }
  const unknown = checkDoc({ kind: 'model', id: 'x' })
  assert.equal(unknown.ok, false)
  if (!unknown.ok) assert.equal(unknown.errors[0]!.code, 'E_DOC_KIND')

  assert.throws(
    () => defineShapeDoc({ kind: 'shape', id: '', parts: [], layers: [] }),
    (err: unknown) => {
      assert.ok(err instanceof SdkError)
      assert.equal((err as SdkError).code, 'E_SHAPE_DOC_SHAPE')
      assert.match((err as Error).message, /^\/id: /)
      return true
    }
  )
  assert.equal(defineFigureDoc(legalFigure()).kind, 'figure')
  assert.equal(defineTypeDoc(legalType()).kind, 'type')
  assert.equal(defineRasterChainDoc(legalChain()).kind, 'raster-chain')
})

test('CT-CHECKDOC-09 栅格链序固定：dither 在 threshold 之前、或没有 quantize 都给 E_DOC_OP_ORDER', () => {
  // 先给 quantize，把「缺调色板」那条排除掉，只留「顺序倒置」这一条
  const reversed = {
    ...legalChain(),
    ops: [
      { op: 'quantize', palette: 'ink-paper' },
      { op: 'dither', matrix: 4, strength: 1 },
      { op: 'threshold', levels: 2 }
    ]
  }
  const a = checkDoc(reversed)
  assert.equal(a.ok, false)
  if (!a.ok) {
    assert.equal(a.errors[0]!.code, 'E_DOC_OP_ORDER')
    assert.equal(a.errors[0]!.path, '/ops/2')
  }
  const noPalette = { ...legalChain(), ops: [{ op: 'dither', matrix: 4, strength: 1 }] }
  const b = checkDoc(noPalette)
  assert.equal(b.ok, false)
  if (!b.ok) assert.match(b.errors[0]!.message, /needs a palette/)
})
