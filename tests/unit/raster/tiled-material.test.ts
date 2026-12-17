import test from 'node:test'
import assert from 'node:assert/strict'
import { compositeTiled, compositeMaterials, pixelAt, type MaterialScene } from '@framegantry/raster'

const box = (x: number, y: number, w: number, h: number) =>
  [
    [x, y],
    [x + w, y],
    [x + w, y + h],
    [x, y + h]
  ] as const

test('分块合成在跨界阴影、祖先遮罩、开口、渐变和非整块边缘处与整幅完全一致', () => {
  const scene: MaterialScene = {
    width: 139,
    height: 87,
    background: '#162236',
    subsamples: 2,
    layers: [
      {
        contour: box(0, 0, 139, 87),
        colors: ['#ffccaa', '#da487a'],
        contactShadow: { from: 'leaf', radius: 14, strength: 0.8 }
      },
      { id: 'frame', contour: box(42, 3, 72, 85), openings: [box(48, 40, 17, 21)], colors: ['#afc'], opacity: 0 },
      { id: 'parent', clipTo: 'frame', contour: box(22, -11, 116, 98), colors: ['#fff'], opacity: 0 },
      { id: 'leaf', clipTo: 'parent', contour: box(66.1, 15.2, 31.4, 64.3), colors: ['#111'] },
      {
        clipTo: 'parent',
        contour: box(20, 10, 90, 70),
        colors: ['#00ffaa', '#00669900'],
        gradient: 'radial',
        materialSpace: box(0, 0, 123, 76),
        clips: [box(24, 24, 115, 54)],
        light: { direction: [1, 0], from: [2, 7, 0], to: [14, 2, 19] }
      }
    ]
  }
  const full = compositeMaterials(scene)
  for (const adaptive of [false, true]) assert.deepEqual(compositeTiled(scene, adaptive).image.data, full.data)
  const noShadow = compositeMaterials({
    ...scene,
    layers: scene.layers.map((l) => ({ ...l, contactShadow: undefined }))
  })
  assert.notDeepEqual(pixelAt(full, 62, 34), pixelAt(noShadow, 62, 34))
})
test('长斜线仅加密实际相交的块，包围盒角落不被标为细节', () => {
  const scene: MaterialScene = {
    width: 256,
    height: 256,
    subsamples: 2,
    layers: [
      {
        contour: [
          [0, 0],
          [256, 255],
          [256, 256]
        ],
        colors: ['#fff']
      }
    ]
  }
  const r = compositeTiled(scene, true)
  assert.ok(r.refined < r.tiles / 2)
  assert.deepEqual(r.image.data, compositeMaterials(scene).data)
})
test('细线移到另一块后高精度跟随，纯色区减少采样并保持输出', () => {
  for (const x of [6.35, 103.6]) {
    const scene: MaterialScene = {
      width: 171,
      height: 99,
      subsamples: 2,
      layers: [
        { contour: box(0, 0, 171, 99), colors: ['#000'] },
        { contour: box(x, 22, 0.61, 34), colors: ['#fff'] }
      ]
    }
    const fixed = compositeTiled(scene),
      adaptive = compositeTiled(scene, true)
    assert.ok(adaptive.refined > 0 && adaptive.refined < adaptive.tiles)
    assert.ok(adaptive.positions < fixed.positions)
    assert.deepEqual(adaptive.image.data, compositeMaterials(scene).data)
  }
})
test('离屏错误仍然拒绝，超出输出和阴影缓冲预算不能绕过检查', () => {
  const scene = { width: 100, height: 100, layers: [{ contour: box(600, 900, 15, 15), colors: ['#333'], opacity: 3 }] }
  assert.throws(() => compositeTiled(scene), { code: 'E_RASTER_MATERIAL' })
  assert.throws(() => compositeTiled({ ...scene, width: 4097, height: 4096 }), { code: 'E_RASTER_MEMORY' })
  assert.throws(
    () =>
      compositeTiled({
        width: 1900,
        height: 1400,
        layers: [
          { contour: box(0, 0, 100, 100), colors: ['#000'], contactShadow: { from: 'a', radius: 1200, strength: 0.5 } },
          { id: 'a', contour: box(0, 0, 70, 70), colors: ['#fff'] }
        ]
      }),
    { code: 'E_RASTER_MEMORY' }
  )
})
test('径向光在长短轴等比例处同亮，边缘衰减', () => {
  const img = compositeTiled({
    width: 151,
    height: 101,
    layers: [{ contour: box(0.5, 0.5, 150, 100), colors: ['#ffffff', '#ffffff00'], gradient: 'radial' }]
  }).image
  assert.deepEqual(pixelAt(img, 105, 50), pixelAt(img, 75, 70))
  assert.ok(pixelAt(img, 75, 50)[3] > pixelAt(img, 105, 50)[3])
})

test('材料坐标跨块只准备一次，不因覆盖开口或着色而跟着切块', () => {
  let beginReads = 0
  const materialSpace = [...box(0, 0, 137, 73)]
  Object.defineProperty(materialSpace, 0, {
    configurable: true,
    get() {
      beginReads++
      return [0, 0]
    }
  })
  const layer = {
    contour: box(0, 0, 137, 73),
    materialSpace,
    openings: [box(28, 28, 78, 10)],
    colors: ['#000000', '#ffffff'],
    direction: [1, 0] as const
  }
  const scene: MaterialScene = { width: 137, height: 73, subsamples: 1, layers: [layer] }
  const fixed = compositeTiled(scene)
  assert.ok(fixed.tiles > 1)
  // The first material coordinate is read for validation and bounds only.
  assert.equal(beginReads, 2)
  assert.deepEqual(fixed.image.data, compositeMaterials(scene).data)
  const noOpening = compositeTiled({ ...scene, layers: [{ ...layer, openings: undefined }] }).image
  for (const x of [40, 65, 100]) assert.deepEqual(pixelAt(fixed.image, x, 40), pixelAt(noOpening, x, 40))
  assert.equal(pixelAt(fixed.image, 65, 32)[3], 0)
  assert.equal(pixelAt(noOpening, 65, 32)[3], 255)
})
