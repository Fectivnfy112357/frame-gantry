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

test('雨棚转向与平移按同一世界姿态采样，不把非正方形覆盖格当世界单位', () => {
  const input = {
    descriptor: {
      owner: { instancePath: 'shot', objectId: 'yard', resultName: 'wet' },
      surfaceId: 'yard-top',
      space: 'world-xz' as const,
      rect: { origin: [-4, 0, -6] as [number, number, number], size: [8, 12] as [number, number] },
      resolution: [8, 12] as [number, number],
      validWindow: { fromSeconds: 4, toSeconds: 6 }
    },
    rainRect: { min: [-4, -6], max: [4, 6] } as const,
    shelterRects: [{ min: [-1, -2], max: [1, 2] }] as const,
    subsamples: 2,
    byteLimit: 1024,
    maxSampleTests: 1024
  }
  const turning = createWetCoverage({ ...input, shelterYaw: [[0, Math.PI / 2]], shelterVelocities: [[1, 0]] })
  const stationary = createWetCoverage(input)
  const rotatedAndMoved = createWetCoverage({ ...input, shelterRects: [{ min: [-1, -1], max: [3, 1] }] })
  assert.equal(turning.animated, true)
  assert.deepEqual(turning.shelterPosesAt(5), [{ x: 1, z: 0, yaw: Math.PI / 2 }])
  assert.deepEqual(turning.copyTexels(4), stationary.copyTexels(4))
  const middle = turning.copyTexels(5)
  assert.deepEqual(middle, rotatedAndMoved.copyTexels(5))
  assert.equal(turning.coverageAt([2.5, 0.5], 5), 0)
  assert.equal(turning.coverageAt([0.5, 1.5], 5), 1)
  assert.deepEqual(turning.copyTexels(4), stationary.copyTexels(4))
  assert.deepEqual(turning.copyTexels(5), middle)
  assert.throws(() => turning.copyTexels(6), /E_COVERAGE_TIME/)
  assert.throws(() => createWetCoverage({ ...input, shelterYaw: [[0, Infinity]] }), /E_COVERAGE_MOTION/)
  assert.throws(() => createWetCoverage({ ...input, shelterYaw: [] }), /E_COVERAGE_MOTION/)
})

test('稀疏雨区只扫实际命中的子像素，半开边界和反序取样等于全格扫描', () => {
  const input = {
    descriptor: {
      owner: { instancePath: 'shot', objectId: 'yard', resultName: 'wet' },
      surfaceId: 'yard-top',
      space: 'world-xz' as const,
      rect: { origin: [0, 0, 0] as [number, number, number], size: [8, 4] as [number, number] },
      resolution: [4, 4] as [number, number],
      validWindow: { fromSeconds: 10, toSeconds: 12 }
    },
    rainRect: { min: [1.5, 0.75], max: [4.5, 2.75] } as const,
    shelterRects: [{ min: [1, 1], max: [3, 2] }] as const,
    shelterVelocities: [[1, 0]] as const,
    subsamples: 2,
    byteLimit: 64,
    maxSampleTests: 128
  }
  const coverage = createWetCoverage(input)
  for (const time of [11, 10, 11.5, 10.5, 11]) {
    const expected = new Float32Array(16)
    for (let j = 0; j < 8; j++)
      for (let i = 0; i < 8; i++) {
        const x = i + 0.5,
          z = (j + 0.5) / 2,
          shift = time - 10
        const rain = x >= 1.5 && x < 4.5 && z >= 0.75 && z < 2.75
        const blocked = x >= 1 + shift && x < 3 + shift && z >= 1 && z < 2
        if (rain && !blocked) expected[Math.floor(j / 2) * 4 + Math.floor(i / 2)]! += 0.25
      }
    assert.deepEqual(coverage.copyTexels(time), expected)
  }
  for (const rainRect of [
    { min: [9, 0], max: [10, 4] },
    { min: [0.6, 0.75], max: [1.4, 2.75] }
  ] as const)
    assert.deepEqual(createWetCoverage({ ...input, rainRect }).copyTexels(11), new Float32Array(16))
})

test('同一已采用接触只湿润自己的有界地面，局部面积和衰减可反序重取', () => {
  const descriptor = {
    owner: { instancePath: 'wet-shot', objectId: 'floor', resultName: 'wetness' },
    surfaceId: 'floor',
    space: 'world-xz' as const,
    rect: { origin: [0, 0, 0] as [number, number, number], size: [4, 4] as [number, number] },
    resolution: [4, 4] as [number, number],
    validWindow: { fromSeconds: 0, toSeconds: 3 }
  }
  const impulse = {
    event: {
      subjectId: 'drop',
      partId: 'origin',
      surfaceId: 'floor',
      kind: 'enter' as const,
      seconds: 0.375,
      crossingIndex: 0,
      worldPoint: [0.5, 0, 0.5] as [number, number, number],
      worldNormal: [0, 1, 0] as [number, number, number],
      relativeVelocity: [0, -1, 0] as [number, number, number]
    },
    radius: 0.4,
    lifetime: 0.5
  }
  const input = {
    descriptor,
    rainRect: null,
    shelterRects: [],
    impacts: [impulse, impulse],
    subsamples: 2,
    byteLimit: 64,
    maxSampleTests: 192
  }
  const coverage = createWetCoverage(input)
  for (const [time, amount] of [
    [0.625, 0.5],
    [0.125, 0],
    [0.375, 1],
    [0.875, 0],
    [0.375, 1]
  ] as const) {
    assert.equal(coverage.coverageAt([0.5, 0.5], time), amount)
    assert.equal(coverage.coverageAt([1.5, 0.5], time), 0)
    assert.equal(coverage.coverageAt([-0.001, 0.5], time), 0)
    assert.equal(coverage.copyTexels(time).filter((value) => value > 0).length, amount > 0 ? 1 : 0)
  }
  assert.throws(
    () =>
      createWetCoverage({
        ...input,
        impacts: [{ ...impulse, event: { ...impulse.event, surfaceId: 'other' } }]
      }),
    /E_COVERAGE_IMPACT/
  )
})
