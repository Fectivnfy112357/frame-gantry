import assert from 'node:assert/strict'
import test from 'node:test'
import { compositeMaterials, inspectMaterials, pixelAt, uniqueColors, type MaterialScene } from '@framegantry/raster'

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
    width: 13,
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
      width: 13,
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

test('UT-RASTER-16 casts contact shadows from clipped coverage and leaves cutouts open', () => {
  const box = (left: number, right: number): [number, number][] => [
    [left, 0],
    [right, 0],
    [right, 4],
    [left, 4]
  ]
  const receiver = {
    contour: box(0, 13),
    colors: ['#ffffff'],
    contactShadow: { from: 'caster', radius: 3, strength: 1 }
  }
  const caster = { id: 'caster', contour: box(2, 12), clips: [box(4, 10)], openings: [box(8, 10)], colors: ['#000000'] }
  const result = compositeMaterials({ width: 13, height: 4, layers: [receiver, caster] })
  assert.equal(pixelAt(result, 0, 2)[0], 255)
  assert.ok(pixelAt(result, 3, 2)[0] < pixelAt(result, 2, 2)[0])
  assert.equal(pixelAt(result, 6, 2)[0], 0)
  assert.ok(pixelAt(result, 8, 2)[0] > 0)
  assert.equal(pixelAt(result, 11, 2)[0], 255)
  assert.throws(() => compositeMaterials({ width: 13, height: 4, layers: [caster, receiver] }), {
    code: 'E_RASTER_MATERIAL'
  })
})

test('UT-RASTER-17 reports visible layer alpha without changing composited pixels', () => {
  const contour = [
    [0, 0],
    [3, 0],
    [3, 1],
    [0, 1]
  ] as const
  const scene: MaterialScene = {
    width: 3,
    height: 1,
    layers: [
      { id: 'base', contour, colors: ['#ffffff'] },
      {
        contour: [
          [1, 0],
          [3, 0],
          [3, 1],
          [1, 1]
        ],
        colors: ['#000000'],
        opacity: 0.5
      },
      {
        contour: [
          [2, 0],
          [3, 0],
          [3, 1],
          [2, 1]
        ],
        colors: ['#ff0000']
      }
    ]
  }
  const result = inspectMaterials(scene, 'base')
  assert.deepEqual(result.contribution, new Float32Array([1, 0.5, 0]))
  assert.deepEqual(result.image.data, compositeMaterials(scene).data)
  assert.throws(() => inspectMaterials(scene, 'missing'), { code: 'E_RASTER_MATERIAL' })
})

test('UT-RASTER-18 inherits ancestor openings and can share the parent material space', () => {
  const contour = [
    [0, 0],
    [5, 0],
    [5, 1],
    [0, 1]
  ] as const
  const opening = [
    [2, 0],
    [3, 0],
    [3, 1],
    [2, 1]
  ] as const
  const region = [
    [1, 0],
    [4, 0],
    [4, 1],
    [1, 1]
  ] as const
  const scene: MaterialScene = {
    width: 5,
    height: 1,
    subsamples: 1,
    layers: [
      { id: 'parent', contour, openings: [opening], colors: ['#ffffff'], opacity: 0 },
      { id: 'child', clipTo: 'parent', contour, colors: ['#ffffff'], opacity: 0 },
      { clipTo: 'child', contour: region, materialSpace: contour, direction: [1, 0], colors: ['#000000', '#ffffff'] }
    ]
  }
  const image = compositeMaterials(scene)
  assert.deepEqual(pixelAt(image, 1, 0), [76, 76, 76, 255])
  assert.deepEqual(pixelAt(image, 2, 0), [0, 0, 0, 0])
  assert.deepEqual(pixelAt(image, 3, 0), [178, 178, 178, 255])
})

test('recolored coverage keeps holes and a local contour edit invalidates only its own sampled result', () => {
  const outline: [number, number][] = [
    [1, 1],
    [9, 1],
    [9, 9],
    [1, 9]
  ]
  const opening: [number, number][] = [
    [3, 3],
    [7, 3],
    [7, 7],
    [3, 7]
  ]
  const draw = (color: string, subsamples: 1 | 2 = 1) =>
    compositeMaterials({
      width: 10,
      height: 10,
      subsamples,
      layers: [{ contour: outline, openings: [opening], colors: [color] }]
    })
  const red = draw('#ff0000')
  const blue = draw('#0000ff')
  assert.deepEqual(
    red.data.filter((_, i) => i % 4 === 3),
    blue.data.filter((_, i) => i % 4 === 3)
  )
  assert.notDeepEqual(pixelAt(red, 1, 1), pixelAt(blue, 1, 1))
  assert.equal(pixelAt(blue, 4, 4)[3], 0)

  opening[2] = [3, 7]
  const edited = draw('#0000ff')
  assert.equal(pixelAt(edited, 6, 6)[3], 255)
  assert.equal(pixelAt(edited, 4, 4)[3], 0)
  assert.equal(pixelAt(edited, 0, 0)[3], 0)
  opening[2] = [7, 7]
  assert.deepEqual(draw('#0000ff').data, blue.data)

  outline[1] = [9.75, 1]
  outline[2] = [9.75, 9]
  assert.equal(pixelAt(draw('#0000ff', 2), 9, 4)[3], 128)
})

test('布局轮廓覆盖与真实材质使用同一采样边界，孔洞和换色不改几何覆盖', async () => {
  const { outlineCoverage } = await import('../../../packages/engine/authoring/src/geometry/coverage.ts')
  // Multiple centers are exactly on these hole edges. Reversed direction
  // must not switch a boundary sample, and ink inside the hole stays absent.
  const outer = [
    [0.125, 0],
    [9.4, 0],
    [10.125, 6.875],
    [1.875, 6.875]
  ] as const
  const hole = box(3.125, 2.125, 7.125, 4.625)
  const width = 12,
    height = 8,
    scale = 4
  const mask = outlineCoverage({
    contours: [outer, hole],
    rule: 'evenodd',
    bounds: { x: 0, y: 0, width, height },
    scale,
    budgetBytes: width * height * scale * scale,
    layer: 'bent-piece',
    outlineError: 0
  })
  const scene: MaterialScene = {
    width,
    height,
    subsamples: scale,
    layers: [{ contour: outer, openings: [hole], colors: ['#ff0000'] }]
  }
  const rendered = compositeMaterials(scene)
  const recolored = compositeMaterials({
    ...scene,
    layers: [{ ...scene.layers[0]!, contour: [...outer].reverse(), colors: ['#0000ff'] }]
  })
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++) {
      let count = 0
      for (let j = 0; j < scale; j++)
        for (let i = 0; i < scale; i++)
          count += Number(mask.samples[(y * scale + j) * mask.width + x * scale + i] === 255)
      const alpha = Math.round((255 * count) / (scale * scale))
      assert.equal(pixelAt(rendered, x, y)[3], alpha)
      assert.equal(pixelAt(recolored, x, y)[3], alpha)
    }
})
