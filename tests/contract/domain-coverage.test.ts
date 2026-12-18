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
  const scene = new T.Scene()
  const mount = { instancePath: descriptor.owner.instancePath, scene }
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
    { dry: '#ffffff', wet: '#000000' },
    mount
  )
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

test('真实 Three 粗糙度图按明确端点读取覆盖，且不改变等色反照率', async () => {
  const T = await import('three')
  const { buildCoverageSurface } = await import('../../packages/engine/scene3d/src/materials/coverage-surface.ts')
  const scene = new T.Scene()
  const mount = { instancePath: descriptor.owner.instancePath, scene }
  const input = {
    descriptor,
    rainRect: { min: [0, 0], max: [4, 4] } as const,
    shelterRects: [{ min: [0, 0], max: [1.5, 4] } as const],
    subsamples: 2,
    byteLimit: 1024,
    maxSampleTests: 1024
  }
  assert.throws(
    () => buildCoverageSurface(T, input, { dry: '#ffffff', wet: '#ffffff', roughness: { dry: 0.8, wet: -1 } }, mount),
    /E_COVERAGE_ROUGHNESS/
  )
  const surface = buildCoverageSurface(
    T,
    input,
    { dry: '#ffffff', wet: '#ffffff', roughness: { dry: 0.8, wet: 0.2 } },
    mount
  )
  scene.add(surface.mesh)
  const material = surface.mesh.material
  assert.ok(material.isMeshStandardMaterial)
  assert.equal(material.roughness, 1)
  const empty = [material.map, material.roughnessMap]
  surface.at(1)
  assert.equal(material.map.colorSpace, T.LinearSRGBColorSpace)
  assert.equal(material.roughnessMap.colorSpace, T.NoColorSpace)
  assert.deepEqual(
    Array.from(material.roughnessMap.image.data.slice(0, 16)).filter((_, i) => i % 4 === 1),
    [0.8, 0.5, 0.2, 0.2].map(Math.fround)
  )
  assert.deepEqual([...new Set(material.map.image.data)], [1])
  const inWindow = [material.map, material.roughnessMap]
  surface.at(3)
  assert.equal(material.roughnessMap, empty[1])
  assert.equal(material.roughnessMap.image.data[1], Math.fround(0.8))
  let releases = 0
  for (const tex of [...empty, ...inWindow]) tex.addEventListener('dispose', () => releases++)
  material.dispose()
  surface.mesh.geometry.dispose()
  assert.equal(releases, 4)
})

test('移动遮蔽按实际时刻更新同一光照材质，逆序和重入无历史残留', async () => {
  const T = await import('three')
  const { buildCoverageSurface } = await import('../../packages/engine/scene3d/src/materials/coverage-surface.ts')
  const scene = new T.Scene()
  const mount = { instancePath: descriptor.owner.instancePath, scene }
  const input = {
    descriptor,
    rainRect: { min: [0, 0], max: [4, 4] } as const,
    shelterRects: [{ min: [0, 0], max: [1, 4] }] as const,
    shelterVelocities: [[2, 0]] as const,
    subsamples: 2,
    byteLimit: 1024,
    maxSampleTests: 1024
  }
  for (const shelterVelocities of [[], [[NaN, 0]], [[Infinity, 0]]])
    assert.throws(
      () => createWetCoverage({ ...input, shelterVelocities: shelterVelocities as [number, number][] }),
      /E_COVERAGE_MOTION/
    )
  const surface = buildCoverageSurface(T, input, { dry: '#fff', wet: '#fff', roughness: { dry: 0.8, wet: 0.2 } }, mount)
  scene.add(surface.mesh)
  const material = surface.mesh.material
  surface.at(1)
  const coverageMap = material.roughnessMap
  const row = () => Array.from(coverageMap.image.data.slice(0, 16)).filter((_, i) => i % 4 === 1)
  const expected = (values: number[]) => values.map(Math.fround)
  assert.deepEqual(row(), expected([0.8, 0.2, 0.2, 0.2]))
  assert.equal(surface.sample([1.5, 0, 1.5], 1.25), 0.5)
  surface.at(1.25)
  assert.equal(material.roughnessMap, coverageMap)
  assert.deepEqual(row(), expected([0.5, 0.5, 0.2, 0.2]))
  surface.at(2)
  assert.deepEqual(row(), expected([0.2, 0.2, 0.8, 0.2]))
  surface.at(3)
  assert.equal(surface.sample([1, 0, 1], 3), null)
  assert.notEqual(material.roughnessMap, coverageMap)
  surface.at(1)
  assert.deepEqual(row(), expected([0.8, 0.2, 0.2, 0.2]))

  surface.at(1.25)
  const warm = coverageMap.image.data.slice()
  let released = 0
  coverageMap.addEventListener('dispose', () => released++)
  // A retired backing geometry cannot keep the old surface registered, even
  // while the mesh still points at it and the material teardown has not run.
  surface.mesh.geometry.dispose()
  assert.equal(released, 1)
  assert.throws(() => surface.at(1.25), /E_COVERAGE_SCOPE.*released/)
  surface.mesh.removeFromParent()
  const rebuilt = buildCoverageSurface(T, input, { dry: '#fff', wet: '#fff', roughness: { dry: 0.8, wet: 0.2 } }, mount)
  scene.add(rebuilt.mesh)
  rebuilt.at(1.25)
  assert.notEqual(rebuilt.mesh.material.roughnessMap, coverageMap)
  assert.deepEqual(rebuilt.mesh.material.roughnessMap.image.data, warm)
  material.dispose()
  assert.equal(released, 1)
  assert.equal(rebuilt.sample([1.5, 0, 1.5], 1.25), 0.5)
  rebuilt.mesh.geometry.dispose()
  rebuilt.mesh.material.dispose()
})

test('稀疏覆盖按实际上传方的版本合并，换渲染器或恢复上下文必须全量重建', async () => {
  const T = await import('three')
  const { buildCoverageSurface } = await import('../../packages/engine/scene3d/src/materials/coverage-surface.ts')
  const scene = new T.Scene()
  const mount = { instancePath: descriptor.owner.instancePath, scene }
  const surface = buildCoverageSurface(
    T,
    {
      descriptor: { ...descriptor, resolution: [16, 16] },
      rainRect: { min: [0, 0], max: [4, 4] },
      shelterRects: [{ min: [0.5, 0.5], max: [1.5, 1] }],
      shelterVelocities: [[2, 0]],
      subsamples: 2,
      byteLimit: 1024,
      maxSampleTests: 4096
    },
    { dry: '#fff', wet: '#fff', roughness: { dry: 0.8, wet: 0.2 } },
    mount
  )
  scene.add(surface.mesh)
  let records = new WeakMap<object, object>()
  const makeRenderer = (bank: () => WeakMap<object, object>) => ({
    properties: {
      get(texture: object) {
        const values = bank()
        if (!values.has(texture)) values.set(texture, {})
        return values.get(texture)
      }
    }
  })
  const a = makeRenderer(() => records)
  const other = new WeakMap<object, object>()
  const b = makeRenderer(() => other)
  const material = surface.mesh.material
  const before = (renderer: unknown, targetScene: unknown) =>
    surface.mesh.material.onBeforeRender(renderer, targetScene, undefined, surface.mesh.geometry, surface.mesh)
  const upload = () => {
    for (const tex of [material.map, material.roughnessMap]) {
      tex.clearUpdateRanges()
      tex.onUpdate(tex)
    }
  }
  surface.at(1)
  const tex = material.roughnessMap
  before(a, scene)
  assert.deepEqual(tex.updateRanges, [])
  upload()
  surface.at(1.125)
  surface.at(1.25) // Intermediate state was never drawn.
  before(a, scene)
  assert.deepEqual(tex.updateRanges, [
    { start: 776, count: 24 },
    { start: 840, count: 24 }
  ])
  upload()
  const stable = tex.version
  surface.at(1.251)
  before(a, scene)
  assert.equal(tex.version, stable, 'unchanged grid must not reupload')
  surface.at(1.5)
  before(b, scene)
  assert.deepEqual(tex.updateRanges, [])
  upload()
  surface.at(1.25)
  before(a, scene)
  assert.deepEqual(tex.updateRanges, [])
  upload()
  surface.at(1.5)
  records = new WeakMap() // WebGLProperties are recreated after context restore.
  before(a, scene)
  assert.deepEqual(tex.updateRanges, [])
  material.dispose()
  surface.mesh.geometry.dispose()
})

test('无光照地面只上传固定雨区内的单通道纹理，干区与 CPU 原网格一致', async () => {
  const T = await import('three')
  const { buildCoverageSurface } = await import('../../packages/engine/scene3d/src/materials/coverage-surface.ts')
  const scene = new T.Scene()
  const mount = { instancePath: descriptor.owner.instancePath, scene }
  const surface = buildCoverageSurface(
    T,
    {
      descriptor,
      rainRect: { min: [1, 1], max: [3, 3] },
      shelterRects: [{ min: [1, 1], max: [2, 3] }],
      shelterVelocities: [[1, 0]],
      subsamples: 1,
      byteLimit: 1024,
      maxSampleTests: 1024
    },
    { dry: '#fff', wet: '#000' },
    mount
  )
  scene.add(surface.mesh)
  const uniforms = surface.mesh.material.uniforms
  const texture = uniforms.coverage.value
  assert.deepEqual(uniforms.fullGrid.value.toArray(), [4, 4])
  assert.deepEqual(uniforms.cropGrid.value.toArray(), [1, 1, 2, 2])
  assert.equal(texture.format, T.RedFormat)
  assert.deepEqual([texture.image.width, texture.image.height], [2, 2])
  for (const second of [1, 2, 1]) {
    surface.at(second)
    assert.deepEqual(
      [...texture.image.data],
      (
        [
          [1.5, 1.5],
          [2.5, 1.5],
          [1.5, 2.5],
          [2.5, 2.5]
        ] as const
      ).map(([x, z]) => surface.sample([x, 0, z], second))
    )
    assert.equal(surface.sample([0.5, 0, 1.5], second), 0)
  }
  const version = texture.version
  surface.at(1.01)
  assert.equal(texture.version, version, '量化后的覆盖不变，不重发纹理')
  surface.at(3)
  assert.equal(uniforms.present.value, 0)
  surface.mesh.material.dispose()
  surface.mesh.geometry.dispose()
})

test('有光照材质只改偏移雨区内的上传行，CPU 快照仍按全世界网格寻址', async () => {
  const T = await import('three')
  const { copyCoverageUpload, coverageTexelBounds } =
    await import('../../packages/engine/scene3d/src/environment/wet-coverage.ts')
  const { buildCoverageSurface } = await import('../../packages/engine/scene3d/src/materials/coverage-surface.ts')
  const scene = new T.Scene()
  const mount = { instancePath: descriptor.owner.instancePath, scene }
  const input = {
    descriptor: { ...descriptor, resolution: [8, 8] as [number, number] },
    rainRect: { min: [1, 2.5], max: [2, 3] } as const,
    shelterRects: [{ min: [1, 2.5], max: [1.5, 3] } as const],
    shelterVelocities: [[0.5, 0]] as const,
    subsamples: 1,
    byteLimit: 1024,
    maxSampleTests: 1024
  }
  const cpu = createWetCoverage(input)
  assert.deepEqual(coverageTexelBounds(cpu), [2, 5, 2, 1])
  const crop = copyCoverageUpload(cpu, 1)
  assert.deepEqual([...crop], [0, 1])
  crop.fill(5)
  const full = cpu.copyTexels(1)
  assert.equal(full.length, 64)
  assert.equal(full[5 * 8 + 3], 1)
  assert.equal(
    full.reduce((n, value) => n + value, 0),
    1
  )
  assert.deepEqual([...copyCoverageUpload(cpu, 2)], [1, 0])

  const surface = buildCoverageSurface(
    T,
    input,
    {
      dry: '#ffffff',
      wet: '#ffffff',
      roughness: { dry: 0.8, wet: 0.2 }
    },
    mount
  )
  const records = new WeakMap<object, object>()
  const renderer = {
    properties: {
      get(texture: object) {
        if (!records.has(texture)) records.set(texture, {})
        return records.get(texture)
      }
    }
  }
  scene.add(surface.mesh)
  const material = surface.mesh.material
  try {
    surface.at(1)
    material.onBeforeRender(renderer, scene, undefined, surface.mesh.geometry, surface.mesh)
    for (const texture of [material.map, material.roughnessMap]) texture.onUpdate(texture)
    surface.at(2)
    material.onBeforeRender(renderer, scene, undefined, surface.mesh.geometry, surface.mesh)
    const texture = material.roughnessMap
    const start = ((8 - 1 - 5) * 8 + 2) * 4
    assert.deepEqual(texture.updateRanges, [{ start, count: 8 }])
    const values = texture.image.data as Float32Array
    assert.equal(values[start + 1], Math.fround(0.2))
    assert.equal(values[start + 5], Math.fround(0.8))
    assert.equal(values[start - 3], Math.fround(0.8))
    assert.equal(surface.sample([1.25, 0, 2.75], 2), 1)
  } finally {
    material.dispose()
    surface.mesh.geometry.dispose()
  }
})
