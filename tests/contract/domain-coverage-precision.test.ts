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

test('世界原点平移或同比缩放不改变雨区边界两侧的覆盖与材质混合', () => {
  const construct = (originX: number, originZ: number, scale = 1) => {
    const coverage = createWetCoverage({
      descriptor: {
        owner: { instancePath: 'shot', objectId: 'deck', resultName: 'rain' },
        surfaceId: 'deck-top',
        space: 'world-xz',
        rect: { origin: [originX, 3, originZ], size: [4 * scale, 8 * scale] },
        resolution: [2, 2],
        validWindow: { fromSeconds: 1, toSeconds: 2 }
      },
      rainRect: { min: [originX, originZ], max: [originX + 2 * scale, originZ + 8 * scale] },
      shelterRects: [{ min: [originX, originZ + 6 * scale], max: [originX + 2 * scale, originZ + 8 * scale] }],
      subsamples: 2,
      byteLimit: 1024,
      maxSampleTests: 1024
    })
    const masks = createMaskRegistry('shot')
    masks.registerEnvironment('wet', coverage)
    assert.throws(() => coverage.coverageAt([Infinity, originZ], 1), /E_COVERAGE_POINT/)
    const offsets = [
      [0, 0],
      [2, 0],
      [0, 4],
      [2, 4],
      [4, 0],
      [0, 8]
    ] as const
    return {
      coverage: offsets.map(([x, z]) => coverage.coverageAt([originX + x * scale, originZ + z * scale], 1)),
      material: offsets.map(([x, z]) =>
        masks.apply('deck', 'deck-top', 'wet', [originX + x * scale, 42, originZ + z * scale], 1, 0.75, 0.25)
      )
    }
  }
  // Each cell covers 2×4 m: one fully wet 8 m² cell, one half-wet 4 m² cell, and two dry cells.
  const expected = { coverage: [1, 0, 0.5, 0, 0, 0], material: [0.25, 0.75, 0.5, 0.75, 0.75, 0.75] }
  assert.deepEqual(construct(0, 0), expected)
  assert.deepEqual(construct(2 ** 53, 2 ** 53), expected)
  assert.deepEqual(construct(0, 0, 2 ** -600), expected)
})
