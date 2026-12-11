import assert from 'node:assert/strict'
import test from 'node:test'
import { compositeMaterials, pixelAt, uniqueColors, type MaterialScene } from '@framegantry/raster'

const box = (x: number, y: number, right: number, bottom: number) =>
  [
    [x, y],
    [right, y],
    [right, bottom],
    [x, bottom]
  ] as const

test('UT-RASTER-13 continuous material uses both spatial axes and renders deterministically', () => {
  const scene: MaterialScene = {
    width: 32,
    height: 24,
    layers: [
      {
        contour: box(0, 0, 32, 24),
        colors: ['#161840', '#287b9e', '#dbf8e7'],
        direction: [0, 1],
        light: { direction: [1, 0], from: [0, -19, 18], to: [24, 8, -22] }
      }
    ]
  }
  const result = compositeMaterials(scene)
  assert.deepEqual(compositeMaterials(scene).data, result.data)
  const oneAxis = compositeMaterials({ ...scene, layers: [{ ...scene.layers[0]!, light: undefined }] })
  assert.deepEqual(pixelAt(oneAxis, 4, 8), pixelAt(oneAxis, 24, 8))
  assert.notDeepEqual(pixelAt(result, 4, 8), pixelAt(result, 24, 8))
  assert.ok(uniqueColors(result).count > uniqueColors(oneAxis).count * 8)
})

test('UT-RASTER-14 opacity, clipping and openings share each color sample', () => {
  const image = compositeMaterials({
    width: 12,
    height: 12,
    subsamples: 4,
    layers: [
      { contour: box(0, 0, 12, 12), colors: ['#0000ff80'] },
      {
        contour: box(0, 0, 12, 12),
        clips: [box(2, 0, 12, 12), box(0, 2, 12, 12)],
        openings: [box(5, 5, 8, 8)],
        colors: ['#ff0000'],
        opacity: 0.25
      }
    ]
  })
  assert.deepEqual(pixelAt(image, 0, 4), [0, 0, 255, 128])
  assert.deepEqual(pixelAt(image, 4, 0), [0, 0, 255, 128])
  assert.deepEqual(pixelAt(image, 6, 6), [0, 0, 255, 128])
  assert.deepEqual(pixelAt(image, 4, 4), [102, 0, 153, 160])
  const edge = (subsamples: MaterialScene['subsamples']) =>
    compositeMaterials({
      width: 12,
      height: 12,
      subsamples,
      layers: [{ contour: box(2.5, 0, 12, 12), colors: ['#ff0000'] }]
    })
  const alpha = pixelAt(edge(4), 2, 4)[3]
  assert.ok(alpha > 0 && alpha < 255)
  assert.notEqual(alpha, pixelAt(edge(1), 2, 4)[3])
})

test('UT-RASTER-15 material compositor rejects invalid declarations and excessive sample buffers', () => {
  assert.throws(() => compositeMaterials({ width: 4096, height: 4096, layers: [] }), { code: 'E_RASTER_MEMORY' })
  const layer = { contour: box(0, 0, 4, 4), colors: ['#fff'] }
  for (const invalid of [{ direction: [0, 0] as const }, { opacity: 2 }, { colors: [] }]) {
    assert.throws(
      () =>
        compositeMaterials({
          width: 4,
          height: 4,
          layers: [{ ...layer, ...invalid }]
        }),
      { code: 'E_RASTER_MATERIAL' }
    )
  }
})
