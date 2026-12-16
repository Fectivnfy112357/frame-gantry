import test from 'node:test'
import assert from 'node:assert/strict'
import { coverageDescriptorSchema } from '@framegantry/schema'
import { createMaskRegistry, createWetCoverage } from '@framegantry/scene3d'

const owner = { instancePath: 'shotA', objectId: 'deck', resultName: 'rain' }
const descriptor = {
  owner,
  surfaceId: 'deck-top',
  space: 'world-xz' as const,
  rect: { origin: [0, 0, 0] as [number, number, number], size: [4, 4] as [number, number] },
  resolution: [4, 4] as [number, number],
  validWindow: { fromSeconds: 1, toSeconds: 3 }
}

test('真实雨区与遮蔽面生成的覆盖只供同实例表面读取，窗口外明确缺席', () => {
  const coverage = createWetCoverage({
    descriptor,
    rainRect: { min: [0, 0], max: [4, 4] },
    shelterRects: [{ min: [0, 0], max: [2, 4] }],
    subsamples: 1,
    byteLimit: 1024,
    maxSampleTests: 1024
  })
  assert.deepEqual(coverageDescriptorSchema.parse(coverage.descriptor), descriptor)
  assert.equal(coverage.coverageAt([3.5, 1.5], 2), 1)
  assert.equal(coverage.coverageAt([0.5, 1.5], 2), 0)
  assert.equal(coverage.coverageAt([5, 1], 2), 0)
  assert.throws(() => coverage.coverageAt([3.5, 1.5], 3), /E_COVERAGE_TIME/)
  const a = createMaskRegistry('shotA')
  const b = createMaskRegistry('shotB')
  a.registerEnvironment('wet', coverage)
  assert.equal(a.apply('deck', 'deck-top', 'wet', [3.5, 0, 1.5], 2, 0.8, 0.2), 0.2)
  assert.equal(a.apply('deck', 'deck-top', 'wet', [0.5, 0, 1.5], 2, 0.8, 0.2), 0.8)
  assert.equal(a.apply('deck', 'deck-top', 'wet', [3.5, 0, 1.5], 3, 0.8, 0.2), null)
  assert.throws(() => b.apply('deck', 'deck-top', 'wet', [3.5, 0, 1.5], 2, 0.8, 0.2), /E_MASK_MISSING/)
  assert.throws(() => b.registerEnvironment('wet', coverage), /E_MASK_SCOPE/)
  assert.throws(() => a.registerEnvironment('wet', coverage), /E_MASK_DUPLICATE/)
  assert.throws(() => a.apply('deck', 'other-surface', 'wet', [3.5, 0, 1.5], 2, 0.8, 0.2), /E_MASK_MISSING/)
  assert.equal(coverage.coverageAt([3.5, 1.5], 1), 1)
  assert.equal(coverage.coverageAt([4, 1.5], 2), 0)
  assert.throws(
    () =>
      createWetCoverage({
        descriptor,
        rainRect: { min: [0, 0], max: [4, 4] },
        shelterRects: [],
        subsamples: 1,
        byteLimit: 1024,
        maxSampleTests: 1
      }),
    /E_COVERAGE_BUDGET/
  )
})

test('静态地面拒绝世界变换漂移，材质回收时释放其覆盖纹理', async () => {
  const T = await import('three')
  const { buildCoverageSurface } = await import('../../packages/engine/scene3d/src/materials/coverage-surface.ts')
  const surface = buildCoverageSurface(
    T,
    {
      descriptor,
      rainRect: { min: [0, 0], max: [4, 4] },
      shelterRects: [],
      subsamples: 1,
      byteLimit: 1024,
      maxSampleTests: 1024
    },
    { dry: '#ffffff', wet: '#000000' }
  )
  const scene = new T.Scene()
  scene.add(surface.mesh)
  surface.at(1)
  assert.equal(surface.sample([1, 0, 1], 1), 1)
  assert.equal(surface.sample([4, 0, 1], 1), 0)
  assert.equal(surface.sample([1, 0, 1], 3), null)
  surface.mesh.position.x += 1
  assert.throws(() => surface.at(1), /E_COVERAGE_TRANSFORM/)
  const texture = surface.mesh.material.uniforms.coverage.value
  let released = 0
  texture.addEventListener('dispose', () => released++)
  surface.mesh.material.dispose()
  surface.mesh.geometry.dispose()
  assert.equal(released, 1)
})
