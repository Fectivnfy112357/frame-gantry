import assert from 'node:assert/strict'
import test from 'node:test'
import { compositeMaterials, renderIllustration, type MaterialLayer } from '@framegantry/raster'
test('UT-ILLUSTRATION-05 裁剪和渐变跨分带边界保持与整幅超采样逐字节相同', () => {
  const layers: MaterialLayer[] = [
    {
      contour: [
        [0, 0],
        [100, 0],
        [100, 202],
        [0, 202]
      ],
      colors: ['#fcedaa', '#2b3768']
    },
    {
      contour: [
        [-8, 11],
        [96, 81],
        [63, 212],
        [2, 187]
      ],
      clips: [
        [
          [8, 25],
          [91, 25],
          [90, 202],
          [7, 200]
        ]
      ],
      colors: ['#f05c45', '#85bdef', '#480724'],
      opacity: 0.78
    }
  ]
  const size = { width: 100, height: 202 }
  const image = renderIllustration({ ...size, layers, finish: 'cel' })
  const expected = compositeMaterials({ ...size, layers, subsamples: 2 })
  assert.deepEqual(image.data, expected.data)
})

test('扰动只改场景蒙版内的颜色，方向可换，透明剪口和蒙版外零改变', () => {
  const size = { width: 100, height: 128 }
  const layers: MaterialLayer[] = [
    {
      contour: [
        [4, 4],
        [96, 4],
        [96, 112],
        [4, 112]
      ],
      openings: [
        [
          [15, 80],
          [45, 80],
          [45, 100],
          [15, 100]
        ]
      ],
      colors: ['#000014', '#c9cfff', '#4875d9'],
      direction: [1, 1]
    }
  ]
  const scene = { ...size, layers, finish: 'cel' } as const
  const dry = renderIllustration(scene).data
  const ripple = {
    mask: [
      [0, 73],
      [100, 73],
      [100, 128],
      [0, 128]
    ],
    direction: [1, 0],
    strength: 1
  } as const
  const wet = renderIllustration({ ...scene, ripple }).data
  const vertical = renderIllustration({ ...scene, ripple: { ...ripple, direction: [0, 1] } }).data
  assert.deepEqual(wet.slice(0, 73 * 100 * 4), dry.slice(0, 73 * 100 * 4))
  assert.notDeepEqual(wet, dry)
  assert.notDeepEqual(wet, vertical)
  for (let i = 3; i < dry.length; i += 4) {
    assert.equal(wet[i], dry[i])
    if (!dry[i]) assert.deepEqual(wet.slice(i - 3, i), dry.slice(i - 3, i))
  }
  assert.deepEqual(renderIllustration({ ...scene, ripple: { ...ripple, strength: 0 } }).data, dry)
})
