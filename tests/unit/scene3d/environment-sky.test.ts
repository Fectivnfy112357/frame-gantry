import test from 'node:test'
import assert from 'node:assert/strict'
import * as T from 'three'
import { install } from '../../../packages/engine/scene3d/src/vendor-entry.ts'

const config = {
  width: 256,
  zenith: [0.1, 0.15, 0.4],
  horizon: [1, 0.6, 0.3],
  ground: [0.04, 0.06, 0.1],
  sun: { elevation: 22.5, azimuth: 0, radiusDeg: 3, disc: [17, 9, 3], halo: [1, 0.2, 0.1] }
}
const clouds = { seed: 78, coverage: 0.57, scale: 0.4, azimuth: 30, stretch: 4, color: [0.15, 0.15, 0.16] }

function owner() {
  const resources = new Set<InstanceType<typeof T.Texture>>()
  const { environment } = install({ THREE: T }).bind(
    {},
    {
      retainResource(texture: InstanceType<typeof T.Texture>) {
        resources.add(texture)
        texture.addEventListener('dispose', () => resources.delete(texture))
      }
    }
  )
  return { sky: environment.sky, resources }
}

function intensity(texture: InstanceType<typeof T.DataTexture>, u: number, v: number) {
  const { data, width, height } = texture.image
  return T.DataUtils.fromHalfFloat(data[(Math.floor(v * height) * width + Math.floor(u * width)) * 4]!)
}

test('日盘、灯光方向及线性经纬图采用同一球面坐标，背面和地面不受日盘直射', () => {
  const { sky, resources } = owner()
  for (const [azimuth, u] of [
    [0, 0.75],
    [90, 0.5],
    [180, 0.25],
    [-90, 0]
  ] as const) {
    const { texture, sunDirection } = sky({ ...config, sun: { ...config.sun, azimuth } })
    assert.equal(texture.image.width, 256)
    assert.equal(texture.image.height, 128)
    assert.equal(texture.type, T.HalfFloatType)
    assert.equal(texture.colorSpace, T.LinearSRGBColorSpace)
    assert.equal(texture.mapping, T.EquirectangularReflectionMapping)
    assert.equal(texture.wrapS, T.RepeatWrapping)
    const ray = new T.Vector3().setFromSphericalCoords(1, Math.PI * 0.375, (azimuth * Math.PI) / 180)
    assert.ok(ray.distanceTo(new T.Vector3(...sunDirection)) < 1e-9)
    assert.ok(intensity(texture, u, 0.625) > 16)
    assert.ok(intensity(texture, (u + 0.5) % 1, 0.625) < 1)
    assert.ok(Math.abs(intensity(texture, 0.25, 0.1) - 0.04) < 0.001)
    assert.equal(resources.size, 1)
    texture.dispose()
  }
  assert.equal(resources.size, 0)
})

test('横跨经度零点的日盘连续。云层可重复、独立旋转和关闭，不保留生成场', () => {
  const { sky, resources } = owner()
  const spec = { ...config, sun: { ...config.sun, azimuth: -90 } }
  const clear = sky(spec).texture
  assert.equal(intensity(clear, 0, 0.625), intensity(clear, 0.999, 0.625))
  const bake = (options: typeof clouds) => sky({ ...spec, clouds: options }).texture.image.data
  const data = bake(clouds)
  assert.equal(resources.size, 2)
  assert.deepEqual(bake(clouds), data)
  assert.deepEqual(bake({ ...clouds, coverage: 0 }), clear.image.data)
  assert.notDeepEqual(data, clear.image.data)
  assert.notDeepEqual(bake({ ...clouds, azimuth: 75 }), data)
  assert.notDeepEqual(bake({ ...clouds, seed: 168 }), data)
  for (const t of resources) t.dispose()
  assert.equal(resources.size, 0)
})

test('地平线半宽按高度角混合线性辐射，不改变下半球或太阳方向', () => {
  const { sky } = owner()
  const spec = { ...config, sun: { ...config.sun, disc: [0, 0, 0], halo: [0, 0, 0] } }
  const clear = sky(spec)
  // 经度、纬度均按纹素中心取样，让半宽精确落在第八行天空纹素。
  const angle = (7.5 * 360) / spec.width
  const band = sky({ ...spec, horizonWidthDeg: angle })
  const v = 0.5 + angle / 180
  assert.ok(Math.abs(intensity(band.texture, 0, v) - 0.55) < 0.001)
  assert.ok(intensity(band.texture, 0, v / 2 + 0.25) > intensity(band.texture, 0, v))
  assert.ok(intensity(band.texture, 0, v + 0.1) < intensity(band.texture, 0, v))
  assert.equal(intensity(clear.texture, 0, 0.2), intensity(band.texture, 0, 0.2))
  assert.deepEqual(clear.sunDirection, band.sunDirection)
  clear.texture.dispose()
  band.texture.dispose()
})

test('细云增加同纬度的局部变化，零细节保留原图，混合只作用于有云的上半球', () => {
  const { sky, resources } = owner()
  const spec = {
    ...config,
    zenith: [1, 1, 1],
    horizon: [1, 1, 1],
    sun: { ...config.sun, disc: [0, 0, 0], halo: [0, 0, 0] }
  }
  function bake(detail?: number, coverage = clouds.coverage) {
    const { texture } = sky({ ...spec, clouds: { ...clouds, detail, coverage } })
    const data = texture.image.data
    texture.dispose()
    return data
  }
  const smooth = bake()
  const fine = bake(1)
  const blend = bake(0.5)
  assert.deepEqual(smooth, bake(0))
  assert.deepEqual(fine, bake(1))
  assert.deepEqual(bake(1, 0), bake(0, 0))
  const start = fine.length / 2
  assert.deepEqual(fine.subarray(0, start), smooth.subarray(0, start))
  // 底色恒定，比较同一纬线上相邻纹素的二阶差分，排除整体明暗偏移。
  const read = (pixels: Uint16Array, i: number) => T.DataUtils.fromHalfFloat(pixels[i]!)
  function variation(data: Uint16Array) {
    let sum = 0
    for (let i = start; i < data.length; i += 4) {
      const x = (i / 4) % spec.width
      if (x > 0 && x + 1 < spec.width) sum += Math.abs(read(data, i - 4) + read(data, i + 4) - 2 * read(data, i))
    }
    return sum
  }
  assert.ok(variation(fine) > variation(smooth))
  for (let i = start; i < fine.length; i += 4)
    assert.ok(Math.abs(read(blend, i) - 0.5 * (read(smooth, i) + read(fine, i))) < 0.001)
  assert.equal(resources.size, 0)
})

test('天空拒绝无效角度、尺寸、极端辐射值与非法云参数，失败后无残留资源', () => {
  const { sky, resources } = owner()
  for (const bad of [
    { width: 123 },
    { width: 129 },
    { width: 2050 },
    { width: NaN },
    { zenith: [0, -1, 2] },
    { horizon: [1, NaN, 1] },
    { horizonWidthDeg: 0 },
    { horizonWidthDeg: 91 },
    { horizonWidthDeg: NaN },
    { sun: { ...config.sun, elevation: 91 } },
    { sun: { ...config.sun, radiusDeg: 0 } },
    { sun: { ...config.sun, azimuth: Infinity } },
    { clouds: { ...clouds, stretch: 0.5 } },
    { clouds: { ...clouds, coverage: 1.1 } },
    { clouds: { ...clouds, detail: -0.1 } },
    { clouds: { ...clouds, detail: 1.1 } },
    { clouds: { ...clouds, detail: NaN } },
    { clouds: { ...clouds, seed: NaN } },
    { clouds, sun: { ...config.sun, disc: [65504, 1, 1], halo: [65504, 1, 1] } }
  ])
    assert.throws(() => sky({ ...config, ...bad }), /E_SKY/)
  assert.equal(resources.size, 0)
  assert.throws(() => install({ THREE: T }).bind({}, {}).environment.sky(config), /E_SKY/)
})
