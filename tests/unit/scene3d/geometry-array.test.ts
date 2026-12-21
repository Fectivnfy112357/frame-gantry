import test from 'node:test'
import assert from 'node:assert/strict'
import * as T from 'three'
import { arrayOf } from '../../../packages/engine/scene3d/src/geometry/array.ts'

test('阵列保留实例 ID 与矩阵，单独释放实例缓冲；共享源不会被误释放', () => {
  const geometry = new T.BoxGeometry(),
    material = new T.MeshBasicMaterial()
  const origin = new T.Matrix4().makeTranslation(-2, 3, 4),
    later = new T.Matrix4().makeRotationY(1).setPosition(6, 7, 8)
  const items = [
    { id: 'left', matrix: origin },
    { id: 'right', matrix: later }
  ]
  const source = { geometry, material, castShadow: true }
  for (let i = 0; i < 3; i++) {
    const { object, ids } = arrayOf(T, source, items)
    assert.deepEqual(ids, ['left', 'right'])
    assert.equal(object.count, 2)
    assert.equal(object.castShadow, true)
    const read = new T.Matrix4()
    object.getMatrixAt(1, read)
    assert.ok(read.elements.every((v: number, k: number) => Math.abs(v - later.elements[k]!) <= 5e-8))
    let buffers = 0,
      shared = 0
    const count = () => shared++
    geometry.addEventListener('dispose', count)
    material.addEventListener('dispose', count)
    object.addEventListener('dispose', () => buffers++)
    object.dispose()
    assert.equal(buffers, 1)
    assert.equal(shared, 0)
    geometry.removeEventListener('dispose', count)
    material.removeEventListener('dispose', count)
  }
  assert.throws(() => arrayOf(T, source, []), { pointer: '/placements' })
  assert.throws(() => arrayOf(T, source, [...items, items[1]!]), { pointer: '/placements/2/id' })
  assert.throws(() => arrayOf(T, source, [{ id: 'flip', matrix: new T.Matrix4().makeScale(-1, 1, 1) }]), {
    pointer: '/placements/0/matrix'
  })
  assert.throws(() => arrayOf(T, { ...source, material: new T.MeshBasicMaterial({ transparent: true }) }, items), {
    pointer: '/source/material'
  })
})

test('array refuses native-buffer collapse and singular transforms but preserves explicitly shared placements', () => {
  const geometry = new T.BoxGeometry()
  const material = new T.MeshBasicMaterial()
  const source = { geometry, material }
  const base = 2 ** 24
  const left = { id: 'left', matrix: new T.Matrix4().makeTranslation(base, 0, 0) }
  const adjacent = { id: 'adjacent', matrix: new T.Matrix4().makeTranslation(base + 1, 0, 0) }
  const representable = { id: 'distinct', matrix: new T.Matrix4().makeTranslation(base + 2, 0, 0) }
  assert.throws(() => arrayOf(T, source, [left, adjacent]), {
    code: 'E_ARRAY_PRECISION',
    pointer: '/placements/1/matrix'
  })
  assert.throws(
    () =>
      arrayOf(T, source, [left, { ...adjacent, matrix: new T.Matrix4().makeRotationY(1).setPosition(base + 1, 0, 0) }]),
    { code: 'E_ARRAY_PRECISION', pointer: '/placements/1/matrix' }
  )
  for (const scale of [1e-50, 1e40])
    assert.throws(() => arrayOf(T, source, [{ id: 'scale', matrix: new T.Matrix4().makeScale(scale, 1, 1) }]), {
      code: 'E_ARRAY_PRECISION',
      pointer: '/placements/0/matrix'
    })
  const { object, ids } = arrayOf(T, source, [left, representable, { id: 'intended-overlap', matrix: left.matrix }])
  try {
    const read = new T.Matrix4()
    assert.deepEqual(ids, ['left', 'distinct', 'intended-overlap'])
    assert.deepEqual(
      ids.map((_, i) => {
        object.getMatrixAt(i, read)
        return read.elements[12]
      }),
      [base, base + 2, base]
    )
  } finally {
    object.dispose()
    geometry.dispose()
    material.dispose()
  }
})
