import assert from 'node:assert/strict'
import test from 'node:test'
import { depthFragments } from '../../../packages/engine/raster/src/depth-fragments.ts'

test('projected translucent fragments composite far to near, including visible contribution', () => {
  const fragments = depthFragments(1, 1024 * 1024)
  fragments.add(0, 4, 0, 0.25, 100, 0, 0)
  fragments.add(0, -2, 2, 1, 0, 0, 100)
  fragments.add(0, 2, 1, 0.5, 0, 100, 0)
  const result = new Float64Array(4),
    trace = new Float32Array(1)
  fragments.paint(result, trace, 2)
  assert.deepEqual([...result], [25, 37.5, 37.5, 1])
  assert.equal(trace[0], 0.375)
})

test('unbounded depth buffers and nonfinite depth reject rather than silently dropping fragments', () => {
  const fragments = depthFragments(2, 1024)
  assert.throws(() => fragments.add(0, Infinity, 0, 1, 0, 0, 0), { code: 'E_RASTER_MATERIAL' })
  assert.throws(() => fragments.add(0, 0, 0, 1, 0, 0, 0), { code: 'E_RASTER_MEMORY' })
})

test('radial stop interpolation uses recovered material points instead of layer bounds', async () => {
  const { compositeMaterials } = await import('../../../packages/engine/raster/src/material.ts')
  const { bytesOf } = await import('../../../packages/engine/raster/src/image.ts')
  const draw = (a: number, b: number) =>
    bytesOf(
      compositeMaterials({
        width: 10,
        height: 10,
        subsamples: 1,
        layers: [
          {
            contour: [
              [a, 0],
              [b, 0],
              [b, 10],
              [a, 10]
            ],
            colors: ['#008000', '#ff8000'],
            gradient: 'radial',
            materialEllipse: { center: [5, 5.5], innerRadius: 1, radius: 4 },
            projection: (x, y) => ({ point: [x, y], depth: 0, normal: [0, 0, 1] })
          }
        ]
      })
    )
  const a = draw(0, 9),
    b = draw(2, 10)
  const read = (pixels: Uint8ClampedArray, x: number) => [...pixels.subarray((5 * 10 + x) * 4, (5 * 10 + x + 1) * 4)]
  assert.deepEqual(read(a, 6), read(b, 6))
  assert.ok(read(a, 7)[0]! > read(a, 5)[0]!)
})
