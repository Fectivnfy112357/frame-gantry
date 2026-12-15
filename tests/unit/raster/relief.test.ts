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

test('局部纹沿弯曲截面收放，仅改变覆盖区的明暗，分块与整图一致', () => {
  const mark = { start: 0.2, end: 0.8, from: -0.5, to: 0.5, width: 0.3, gain: 0.5 }
  const base = {
    root: [0, 32],
    direction: [1, 0],
    length: 100,
    width: 32,
    sections: [
      [0, 0, 16],
      [50, 10, 16],
      [100, 0, 16]
    ],
    curl: 0.3,
    ridge: 0.5,
    transmission: 0.2,
    ribs: 0,
    light: [60, 55],
    reliefStrength: 0
  } as const
  const scene = (gain: number): MaterialScene => ({
    width: 100,
    height: 64,
    subsamples: 2,
    layers: [
      {
        colors: ['#808080'],
        contour: [
          [0, 8],
          [100, 8],
          [100, 56],
          [0, 56]
        ],
        relief: { ...base, marks: [{ ...mark, gain }] }
      }
    ]
  })
  const pixels = (gain: number) => bytesOf(compositeMaterials(scene(gain)))
  const clean = pixels(0),
    bright = pixels(0.5),
    dark = pixels(-0.5)
  const center = 4 * (42 * 100 + 50)
  assert.equal(clean[center], 128)
  assert.ok(bright[center]! > 178 && dark[center]! < 78)
  for (const i of [4 * (32 * 100 + 50), 4 * (24 * 100 + 5), 4 * (42 * 100 + 90)]) assert.equal(clean[i], bright[i])
  for (let i = 3; i < clean.length; i += 4) assert.equal(clean[i], bright[i])
  assert.deepEqual(bytesOf(compositeTiled(scene(0.5)).image), bright)
  assert.throws(() => pixels(2), /E_RASTER_MATERIAL/)
})

test('局部涂层按纵横权重顺序混色，分块结果一致且覆盖不变', () => {
  type Coats = NonNullable<MaterialScene['layers'][number]['coats']>
  const scene = (coats?: Coats): MaterialScene => ({
    width: 80,
    height: 16,
    subsamples: 2,
    layers: [
      {
        contour: [
          [0, 0],
          [80, 0],
          [80, 16],
          [0, 16]
        ],
        colors: ['#800000'],
        coats,
        relief: {
          root: [0, 8],
          direction: [1, 0],
          length: 80,
          width: 16,
          sections: [
            [0, 0, 8],
            [40, 3, 8],
            [80, 0, 8]
          ],
          curl: 0,
          ridge: 0,
          transmission: 0,
          ribs: 0,
          reliefStrength: 0,
          light: [0, 45]
        }
      }
    ]
  })
  const coats: Coats = [
    { color: '#00ff00', blend: 'mix', along: [0, 1, 0], across: [0, 1, 0] },
    { color: '#0000ff', blend: 'screen', opacity: 0.5 }
  ]
  const bytes = bytesOf(compositeMaterials(scene(coats)))
  const at = (x: number, y: number) => 4 * (80 * y + x)
  assert.ok(bytes[at(40, 11) + 1]! > 225 && bytes[at(40, 8) + 1]! < 190)
  assert.ok(bytes[at(0, 8)]! > 120)
  assert.ok(Math.abs(bytes[at(40, 11) + 2]! - 128) <= 1)
  assert.deepEqual(bytes, bytesOf(compositeTiled(scene(coats)).image))
  const reversed = bytesOf(compositeMaterials(scene([...coats].reverse())))
  assert.ok(reversed[at(40, 11) + 2]! < 25)
  const plain = bytesOf(compositeMaterials(scene()))
  assert.deepEqual(
    bytes.filter((_, i) => i % 4 === 3),
    plain.filter((_, i) => i % 4 === 3)
  )
  assert.equal(bytesOf(compositeMaterials(scene([{ color: '#800000', blend: 'multiply' }])))[0], 64)
  for (const bad of [[], [{ color: '#fff', opacity: 2 }], [{ color: '#fff', across: [0, NaN] }]])
    assert.throws(() => compositeMaterials(scene(bad)), /E_RASTER_MATERIAL/)
})

test('涂层沿逆投影后的真实截面取样，弯曲端帽缩短仍能到达最后的色标', () => {
  const scene: MaterialScene = {
    width: 20,
    height: 4,
    subsamples: 2,
    layers: [
      {
        contour: [
          [0, 0],
          [20, 0],
          [20, 4],
          [0, 4]
        ],
        colors: ['#000'],
        relief: {
          root: [0, 2],
          direction: [1, 0],
          length: 25,
          width: 4,
          sections: [
            [0, 0, 2],
            [20, 0, 2]
          ],
          curl: 0,
          ridge: 0,
          transmission: 0,
          ribs: 0,
          reliefStrength: 0,
          light: [0, 90]
        },
        coats: [{ color: '#f00', along: [0, 1] }],
        projection: (x, y) => ({ point: [20 - x, y], normal: [0, 0, 1], depth: 0 }),
        projectionLight: [0, 90]
      }
    ]
  }
  const pixels = bytesOf(compositeMaterials(scene))
  assert.ok(pixels[0]! > 245)
  assert.ok(pixels[4 * 19]! < 10)
  assert.throws(
    () => compositeMaterials({ ...scene, layers: [{ ...scene.layers[0]!, relief: undefined }] }),
    /E_RASTER_MATERIAL/
  )
})

test('局部多尺度条纹保留粗结构，低于两像素的周期退到均值，分块与整图一致', () => {
  const scene = (cycles: number, stretch = 1): MaterialScene => ({
    width: 128,
    height: 16,
    subsamples: 2,
    layers: [
      {
        contour: [
          [0, 0],
          [128, 0],
          [128, 16],
          [0, 16]
        ],
        colors: ['#000'],
        relief: {
          root: [0, 8],
          direction: [1, 0],
          length: 128,
          width: 16,
          sections: [
            [0, 0, 8],
            [128, 0, 8]
          ],
          curl: 0,
          ridge: 0,
          transmission: 0,
          ribs: 0,
          reliefStrength: 0,
          light: [0, 90]
        },
        coats: [{ color: '#fff', waves: [{ along: cycles }, { across: 2 }] }],
        projection: (x, y) => ({ point: [x, y * stretch], depth: 0, normal: [0, 0, 1], inverseY: [0, stretch] }),
        projectionLight: [0, 90]
      }
    ]
  })
  const read = (n: number, s = 1) => bytesOf(compositeTiled(scene(n, s)).image)
  const a = read(4),
    fine = read(96),
    compressed = read(96, 5)
  assert.deepEqual(a, bytesOf(compositeMaterials(scene(4))))
  const at = (x: number, y: number) => 4 * (128 * y + x)
  assert.ok(a[at(0, 0)]! > a[at(16, 0)]! + 90)
  assert.equal(fine[at(0, 0)], fine[at(16, 0)])
  assert.ok(fine[at(0, 0)]! > fine[at(0, 4)]! + 90)
  assert.equal(compressed[at(0, 0)], compressed[at(0, 1)])
  assert.throws(() => read(Infinity), /E_RASTER_MATERIAL/)
})
