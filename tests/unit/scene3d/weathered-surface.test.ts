import assert from 'node:assert/strict'
import { test } from 'node:test'
import * as T from 'three'
import { createMediumKit } from '../../../packages/engine/scene3d/src/environment/medium.ts'
import { checkWeatheredSurface } from '../../../packages/engine/scene3d/src/materials/weathered-surface.ts'

function mounted() {
  const owner: { dispose(): void }[] = []
  const theme: Record<string, string> = { 'color.paint': '#6080ac', 'color.alloy': '#ddd', 'color.dust': '#971' }
  const kit = createMediumKit(
    T,
    (k) => theme[k] ?? null,
    (r) => owner.push(r)
  )
  const field = kit.noise3d({ size: 32, cells: 3, octaves: 3, seed: 37, gain: 0.5 })
  const spec = {
    field,
    size: 51,
    repeat: [2, 3],
    base: { color: 'color.paint', roughness: 0.52, metalness: 0.1 },
    wear: { color: 'color.alloy', roughness: 0.23, metalness: 0.85, amount: 0.9 },
    dust: { color: 'color.dust', roughness: 0.93, metalness: 0, amount: 0.7 },
    micro: { color: 0.2, roughness: 0.1, normal: 0.6 }
  } as const
  return { kit, spec, owner }
}

const { fromHalfFloat: read, toHalfFloat: half } = T.DataUtils
test('三张线性半精度图复用物理材质通道，重复烘焙一致且切线梯度跨越四边', () => {
  const { kit, spec } = mounted()
  const material = kit.weatheredSurface(spec)
  const copy = kit.weatheredSurface(spec)
  assert.equal(material.onBeforeCompile, T.Material.prototype.onBeforeCompile)
  assert.equal(material.isMeshPhysicalMaterial, true)
  assert.equal(material.roughnessMap, material.metalnessMap)
  assert.equal(material.map.colorSpace, T.LinearSRGBColorSpace)
  assert.equal(material.normalMapType, T.TangentSpaceNormalMap)
  for (const key of ['map', 'roughnessMap', 'normalMap']) {
    const tex = material[key]
    assert.deepEqual(tex.image.data, copy[key].image.data)
    assert.equal(tex.type, T.HalfFloatType)
    assert.equal(tex.wrapS, T.RepeatWrapping)
    assert.equal(tex.wrapT, T.RepeatWrapping)
    assert.deepEqual(tex.repeat.toArray(), [2, 3])
    assert.equal(tex.generateMipmaps, true)
    if (key !== 'map') assert.equal(tex.colorSpace, T.NoColorSpace)
  }
  const size = spec.size
  const at = (x: number, y: number) => read(material.roughnessMap.image.data[4 * (x + size * y)])
  for (const [x, y] of [
    [0, 0],
    [0, 19],
    [23, 0],
    [50, 50],
    [13, 50],
    [50, 26]
  ] as const) {
    const dx = at(x === 0 ? 50 : x - 1, y) - at(x === 50 ? 0 : x + 1, y)
    const dy = at(x, y === 0 ? 50 : y - 1) - at(x, y === 50 ? 0 : y + 1)
    const expected = new T.Vector3(dx, dy, 2 / (0.05 * size * spec.micro.normal)).normalize()
    const i = 4 * (x + size * y)
    const n = material.normalMap.image.data
    const actual = new T.Vector3(read(n[i]), read(n[i + 1]), read(n[i + 2])).multiplyScalar(2).subScalar(1)
    assert.ok(expected.distanceTo(actual) < 0.002)
  }
})

test('单独调节磨损、积尘和微表面参数，关闭时还原底材与平坦法线', () => {
  const { kit, spec } = mounted()
  const plain = {
    ...spec,
    wear: { ...spec.wear, amount: 0 },
    dust: { ...spec.dust, amount: 0 },
    micro: { color: 0, roughness: 0, normal: 0 }
  }
  const base = kit.weatheredSurface(plain)
  const rgb = new T.Color('#6080ac').toArray().map(half)
  for (let i = 0; i < spec.size ** 2; i++) {
    const start = i * 4
    assert.deepEqual([...base.map.image.data.slice(start, start + 3)], rgb)
    assert.equal(base.roughnessMap.image.data[start + 1], half(0.52))
    assert.equal(base.metalnessMap.image.data[start + 2], half(0.1))
    assert.deepEqual([...base.normalMap.image.data.slice(start, start + 3)], [half(0.5), half(0.5), half(1)])
  }
  for (const patch of [{ wear: spec.wear }, { dust: spec.dust }]) {
    const m = kit.weatheredSurface({ ...plain, ...patch })
    assert.notDeepEqual(m.map.image.data, base.map.image.data)
    for (const channel of [1, 2])
      assert.ok(
        m.roughnessMap.image.data.some(
          (v: number, i: number) => i % 4 === channel && v !== base.roughnessMap.image.data[i]
        )
      )
  }
  for (const [parameter, slot] of [
    ['color', 'map'],
    ['roughness', 'roughnessMap'],
    ['normal', 'normalMap']
  ] as const) {
    const changed = kit.weatheredSurface({ ...plain, micro: { ...plain.micro, [parameter]: 0.5 } })
    for (const key of ['map', 'roughnessMap', 'normalMap']) {
      if (key === slot) assert.notDeepEqual(changed[key].image.data, base[key].image.data)
      else assert.deepEqual(changed[key].image.data, base[key].image.data)
    }
  }
})

test('拒绝非法参数、失效场和越权颜色，失败不会占有额外资源', () => {
  const { kit, spec, owner } = mounted()
  for (const patch of [
    { size: 2049 },
    { size: 16.3 },
    { repeat: [0, 1] as const },
    { repeat: [1, Infinity] as const },
    { dust: { ...spec.dust, amount: -1 } },
    { wear: { ...spec.wear, metalness: 1.01 } },
    { base: { ...spec.base, color: 'color.unknown' } },
    { micro: { ...spec.micro, normal: NaN } }
  ]) {
    assert.throws(() => kit.weatheredSurface({ ...spec, ...patch }), /E_WEATHERED_SURFACE/)
  }
  assert.throws(() => mounted().kit.weatheredSurface(spec), /E_NOISE_3D/)
  spec.field.dispose()
  assert.throws(() => kit.weatheredSurface(spec), /E_NOISE_3D/)
  assert.equal(owner.length, 1)
})

test('烘焙后可释放输入，双路径拒绝缺失 UV 和失效贴图，宿主只回收各通道一次', () => {
  const { kit, spec, owner } = mounted()
  const material = kit.weatheredSurface(spec)
  const geometry = new T.BoxGeometry()
  const raster = () => material.onBeforeRender(null, null, null, geometry)
  const trace = () => checkWeatheredSurface(material, geometry)
  spec.field.dispose()
  raster()
  trace()
  const uv = geometry.attributes.uv!
  geometry.deleteAttribute('uv')
  assert.throws(raster, /E_WEATHERED_SURFACE/)
  assert.throws(trace, /E_WEATHERED_SURFACE/)
  geometry.setAttribute('uv', uv)
  const original = uv.getX(0)
  uv.setX(0, NaN)
  uv.needsUpdate = true
  assert.throws(trace, /E_WEATHERED_SURFACE/)
  uv.setX(0, original)
  uv.needsUpdate = true
  raster()
  const originalMap = material.map
  material.map = new T.Texture()
  assert.throws(trace, /E_WEATHERED_SURFACE/)
  material.map = originalMap
  let count = 0
  for (const map of [material.map, material.normalMap, material.roughnessMap])
    map.addEventListener('dispose', () => count++)
  material.normalMap.dispose()
  assert.throws(trace, /E_WEATHERED_SURFACE/)
  owner[1]!.dispose()
  material.dispose()
  assert.equal(count, 3)
  assert.throws(raster, /E_WEATHERED_SURFACE/)
  assert.throws(trace, /E_WEATHERED_SURFACE/)
  checkWeatheredSurface(new T.MeshPhysicalMaterial(), geometry.deleteAttribute('uv'))
})
