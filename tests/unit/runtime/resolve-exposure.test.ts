import test from 'node:test'
import assert from 'node:assert/strict'
import { resolveExposurePixels } from '@framegantry/runtime'

test('离线子帧先预乘再在线性光积分，保留透明度且输入不变', () => {
  const a = Uint8Array.from([0, 0, 0, 255, 255, 0, 0, 0]),
    b = Buffer.from([255, 255, 255, 255, 0, 0, 255, 255])
  const input = { width: 2, height: 1, samples: [a, b], weights: [0.5, 0.5] }
  assert.deepEqual([...resolveExposurePixels(input)], [188, 188, 188, 255, 0, 0, 255, 128])
  assert.deepEqual([...a], [0, 0, 0, 255, 255, 0, 0, 0])
  assert.throws(() => resolveExposurePixels({ ...input, opaque: true }), /opaque/)
  assert.deepEqual([...resolveExposurePixels({ ...input, weights: [1, 0] })], [0, 0, 0, 255, 0, 0, 0, 0])
})

test('曝光拒绝错误帧幅、空组及不归一的权重', () => {
  const input = { width: 1, height: 1, samples: [new Uint8Array(4)], weights: [1] }
  for (const delta of [
    { width: -1 },
    { height: 2 },
    { samples: [] },
    { weights: [] },
    { weights: [0.2] },
    { weights: [NaN] },
    { weights: [-1, 2], samples: [...input.samples, ...input.samples] }
  ])
    assert.throws(() => resolveExposurePixels({ ...input, ...delta }), /E_EXPOSURE_PIXELS/)
})
