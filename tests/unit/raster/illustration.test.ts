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
  const image = renderIllustration({ ...size, layers, finish: 'cel', water: false })
  const expected = compositeMaterials({ ...size, layers, subsamples: 2 })
  assert.deepEqual(image.data, expected.data)
})
