import test from 'node:test'
import assert from 'node:assert/strict'
import { createWetCoverage, createMaskRegistry } from '@framegantry/scene3d'

test('子像素部分遮蔽与重复遮蔽按同一组样本计算，不重复扣减', () => {
  const coverage = createWetCoverage({
    descriptor: {
      owner: { instancePath: 'shot', objectId: 'deck', resultName: 'rain' },
      surfaceId: 'deck-top',
      space: 'world-xz',
      rect: { origin: [0, 0, 0], size: [1, 1] },
      resolution: [1, 1],
      validWindow: { fromSeconds: 0, toSeconds: 1 }
    },
    rainRect: { min: [0, 0], max: [1, 1] },
    shelterRects: [
      { min: [0, 0], max: [0.5, 1] },
      { min: [0, 0], max: [0.5, 1] }
    ],
    subsamples: 2,
    byteLimit: 1024,
    maxSampleTests: 1024
  })
  assert.equal(coverage.coverageAt([0.5, 0.5], 0.5), 0.5)
  const masks = createMaskRegistry('shot')
  masks.registerEnvironment('wet', coverage)
  assert.equal(masks.apply('deck', 'deck-top', 'wet', [0.5, 0, 0.5], 0.5, 0.8, 0.2), 0.5)
})
