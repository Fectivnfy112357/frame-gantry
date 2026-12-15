import assert from 'node:assert/strict'
import test from 'node:test'
import { compositeMaterials, compositeTiled, type MaterialScene } from '../../../packages/engine/raster/src/material.ts'
import { bytesOf } from '../../../packages/engine/raster/src/image.ts'

test('部件光向翻转改变横向明暗；透射改变 alpha 而不改变轮廓', () => {
  const scene = (azimuth: number, transmission: number): MaterialScene => ({
    width: 64,
    height: 64,
    subsamples: 2,
    layers: [
      {
        contour: [
          [6, 19],
          [58, 19],
          [58, 45],
          [6, 45]
        ],
        colors: ['#ce9719'],
        relief: {
          root: [6, 32],
          direction: [1, 0],
          length: 52,
          width: 13,
          sections: [
            [0, 0, 13],
            [52, 0, 13]
          ],
          curl: 0.1,
          ridge: 0.8,
          transmission,
          ribs: 6,
          light: [azimuth, 45]
        }
      }
    ]
  })
  const a = bytesOf(compositeMaterials(scene(90, 0)))
  const b = bytesOf(compositeMaterials(scene(-90, 0)))
  const c = bytesOf(compositeMaterials(scene(90, 0.75)))
  const i = (x: number, y: number) => 4 * (64 * y + x)
  assert.ok(a[i(29, 25)]! > a[i(29, 39)]! || a[i(29, 25)]! < a[i(29, 39)]!)
  assert.ok((a[i(29, 25)]! - a[i(29, 39)]!) * (b[i(29, 25)]! - b[i(29, 39)]!) < 0)
  assert.equal(a[i(29, 19) + 3], 255)
  assert.ok(c[i(29, 19) + 3]! > 0 && c[i(29, 19) + 3]! < 255)
  assert.equal(c[i(29, 18) + 3], 0)
  assert.deepEqual(bytesOf(compositeTiled(scene(90, 0.75)).image), c)
  const bad = scene(90, 0)
  assert.throws(
    () =>
      compositeMaterials({
        ...bad,
        layers: [{ ...bad.layers[0]!, relief: { ...bad.layers[0]!.relief!, direction: [0, 0] } }]
      }),
    /E_RASTER_MATERIAL/
  )
})
