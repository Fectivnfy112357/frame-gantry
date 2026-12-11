import assert from 'node:assert/strict'
import { test } from 'node:test'
import { vectorPathBounds } from '../../../packages/engine/raster/src/vector-path.ts'

test('UT-RASTER-19 vector gradient bounds follow curve extrema and relative lines', () => {
  assert.deepEqual(vectorPathBounds('M0 0C0 8 8 8 8 0l2 -3Z'), { x: 0, y: -3, width: 10, height: 9 })
  assert.deepEqual(vectorPathBounds('m2 3q3 10 6 0z'), { x: 2, y: 3, width: 6, height: 5 })
  assert.deepEqual(vectorPathBounds('M5 5l4 0z m2 1 3 1'), { x: 5, y: 5, width: 5, height: 2 })
})
