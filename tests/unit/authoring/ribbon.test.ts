import assert from 'node:assert/strict'
import test from 'node:test'
import { solveRibbons } from '../../../packages/engine/authoring/src/geometry/ribbon.ts'

test('UT-AUTHORING-RIBBON-01 resolves asymmetric profiles, bands and dependent anchors', () => {
  const [parent, band, child] = solveRibbons({
    anchors: { a: { x: 0, y: 0 }, b: { x: 10, y: 0 } },
    pieces: [
      {
        id: 'axis',
        through: ['a', 'b'],
        widths: [
          [1, 2],
          [3, 4]
        ]
      },
      { id: 'band', ribbon: 'axis', across: [0, 0.5] },
      {
        id: 'child',
        region: [{ ribbon: 'axis', at: 1, across: 1 }, 'b', { from: 'a', to: 'b', at: 0.5, across: 0.2 }]
      }
    ]
  })
  assert.deepEqual(parent!.contour[0], { x: 0, y: 1 })
  assert.deepEqual(parent!.contour[32], { x: 10, y: 3 })
  assert.deepEqual(parent!.contour[33], { x: 10, y: -4 })
  assert.equal(band!.clipTo, 'axis')
  assert.deepEqual(band!.contour[32], parent!.contour[32])
  assert.deepEqual(child!.contour, [
    { x: 10, y: -4 },
    { x: 10, y: 0 },
    { x: 5, y: 2 }
  ])
})

test('UT-AUTHORING-RIBBON-02 rejects unavailable parents and invalid width stations', () => {
  assert.throws(() => solveRibbons({ anchors: {}, pieces: [{ id: 'bad', ribbon: 'missing', across: [0, 1] }] }), {
    code: 'E_AUTHORING_RIBBON_REFERENCE'
  })
  assert.throws(
    () =>
      solveRibbons({
        anchors: {},
        pieces: [
          {
            id: 'bad',
            through: ['a', 'b'],
            widths: [
              [0, 1],
              [2, 2]
            ]
          }
        ]
      }),
    { code: 'E_AUTHORING_RIBBON_INPUT' }
  )
})
