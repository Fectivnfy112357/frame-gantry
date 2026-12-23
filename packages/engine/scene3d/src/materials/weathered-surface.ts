import type { NoiseField } from '../environment/periodic-noise.ts'
import { fieldInput, gpuNumber, unit, type TokenResolver } from './field-input.ts'

type Finish = { color: string; roughness: number; metalness: number }
type Band = { axis: 'u' | 'v'; center: number; width: number; strength: number }
export type WeatheredInput = {
  field: NoiseField
  size: number
  repeat?: readonly [number, number]
  base: Finish
  wear: Finish & { amount: number }
  dust: Finish & { amount: number }
  micro: { color: number; roughness: number; normal: number }
  weathering?: { frequency: readonly [number, number]; bands?: readonly Band[] }
  wet?: { amount: number; roughness: number; darkening: number }
}

function validateLayers(input: WeatheredInput, fail: (reason: string) => never) {
  const { weathering, wet } = input
  if (wet !== undefined && (!wet || !unit(wet.amount) || !unit(wet.roughness) || !unit(wet.darkening)))
    fail('invalid wet layer')
  if (weathering !== undefined) {
    const freq = weathering?.frequency
    if (
      !Array.isArray(freq) ||
      freq.length !== 2 ||
      ![...freq].every((n) => Number.isSafeInteger(n) && n > 0 && 2 * n <= input.size)
    )
      fail('invalid weathering frequency')
    const bands = weathering.bands
    if (bands !== undefined) {
      if (!Array.isArray(bands)) fail('expected weathering bands')
      for (const band of bands) {
        if (
          !band ||
          !['u', 'v'].includes(band.axis) ||
          !unit(band.center) ||
          !unit(band.width) ||
          band.width === 0 ||
          !unit(band.strength)
        )
          fail('invalid weathering band')
      }
    }
  }
}

function bake(T: any, input: WeatheredInput, tint: (key: string) => any) {
  const { field, size, base, wear, dust, micro, weathering, wet } = input
  const [fu, fv] = weathering?.frequency ?? [1, 1]
  const baseColor = tint(base.color),
    exposed = tint(wear.color),
    settled = tint(dust.color)
  const color = new Uint16Array(4 * size * size)
  const response = new Uint16Array(color.length)
  const normal = new Uint16Array(color.length)
  const film = wet && wet.amount > 0 ? new Uint16Array(color.length) : undefined
  const { toHalfFloat: half, fromHalfFloat: read } = T.DataUtils
  const { smoothstep, clamp } = T.MathUtils
  const one = half(1)
  const rgb = new T.Color()
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const i = 4 * (x + y * size)
      const u = (x + 0.5) / size,
        v = (y + 0.5) / size
      // 整数频率和斜向基保证两轴平铺。高处先磨去涂层，低处与局部坑洼优先积尘。
      const relief = field.sampleAt([u, v, 0.15])
      const marks = field.sampleAt([3 * fu * u + fv * v, 2 * fv * v, 0.45])
      const grain = field.sampleAt([7 * fu * u - 2 * fv * v, 2 * fu * u + 7 * fv * v, 0.82])
      // 按环形距离算条带，跨接缝仍是同一条压痕。相交处只保留最深的痕迹。
      let pressure = 0
      if (weathering?.bands)
        for (const band of weathering.bands) {
          const d = Math.abs((band.axis === 'u' ? u : v) - band.center)
          const mask = 1 - smoothstep(Math.min(d, 1 - d) / band.width, 0.12, 0.5)
          pressure = Math.max(pressure, mask * band.strength)
        }
      const abrasion = wear.amount * smoothstep(0.38 * marks + 0.62 * relief + 0.12 * pressure, 0.42, 0.68)
      const sediment =
        dust.amount * smoothstep(1 - 0.65 * relief - 0.25 * marks - 0.1 * grain, 0.34, 0.65) * (1 - pressure)
      const substrate = (1 - abrasion) * (1 - sediment)
      const bare = abrasion * (1 - sediment)
      const variation = 2 * grain - 1
      // 填满粗尺度低地后才漫过高地。湿边比积水中心更粗糙，压实处的凹槽更易积水。
      let absorb = 1
      if (film && wet) {
        const elevation = clamp(0.64 * relief + 0.3 * marks + 0.06 * grain - 0.09 * pressure, 0, 1)
        const coverage = smoothstep(wet.amount * 1.24 - elevation, 0, 0.24)
        film[i] = half(coverage)
        film[i + 1] = half(wet.roughness + 0.4 * (1 - wet.roughness) * (1 - coverage))
        film[i + 3] = one
        absorb -= wet.darkening * coverage
      }
      rgb
        .copy(baseColor)
        .lerp(exposed, abrasion)
        .lerp(settled, sediment)
        .multiplyScalar((1 + micro.color * variation) * absorb * (1 - 0.32 * pressure))
      color[i] = half(Math.min(1, rgb.r))
      color[i + 1] = half(Math.min(1, rgb.g))
      color[i + 2] = half(Math.min(1, rgb.b))
      color[i + 3] = one
      // 物理材质从绿蓝通道取粗糙度和金属度，红通道保存生成法线的归一化高度。
      response[i] = half(
        Math.max(
          0,
          0.2 * relief + 0.25 * marks + 0.35 * grain + 0.1 * (1 - abrasion) + 0.1 * sediment - 0.05 * pressure
        )
      )
      response[i + 1] = half(
        clamp(
          base.roughness * substrate +
            wear.roughness * bare +
            dust.roughness * sediment +
            micro.roughness * variation -
            0.085 * pressure,
          0,
          1
        )
      )
      response[i + 2] = half(base.metalness * substrate + wear.metalness * bare + dust.metalness * sediment)
      response[i + 3] = one
    }
  }
  // 计算每个纹素中心的高度梯度，两端同样取周期邻居；缩放按 UV 步长而非固定像素距离。
  const scale = micro.normal * size * 0.025
  const height = (x: number, y: number) => read(response[4 * (((x + size) % size) + size * ((y + size) % size))]!)
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const i = 4 * (x + y * size)
      const localScale = film ? scale * (1 - 0.85 * read(film[i]!)) : scale
      const nx = (height(x - 1, y) - height(x + 1, y)) * localScale
      const ny = (height(x, y - 1) - height(x, y + 1)) * localScale
      const z = 1 / Math.sqrt(1 + nx * nx + ny * ny)
      normal[i] = half(0.5 + 0.5 * nx * z)
      normal[i + 1] = half(0.5 + 0.5 * ny * z)
      normal[i + 2] = half(0.5 + 0.5 * z)
      normal[i + 3] = one
    }
  }
  return { color, response, normal, film }
}

// 路径积分器直接读取材质，不触发光栅的 onBeforeRender。两种入口共用同一生命周期检查。
const surfaces = new WeakMap<object, (geometry: any) => void>()
export function checkWeatheredSurface(material: object, geometry: any) {
  surfaces.get(material)?.(geometry)
}

export function makeWeatheredSurface(
  T: any,
  resolve: TokenResolver | undefined,
  input: WeatheredInput,
  check: (field: NoiseField) => void
) {
  const { fail, tint } = fieldInput(T, resolve, 'E_WEATHERED_SURFACE')
  if (!input) fail('missing surface')
  const { field, size, repeat = [1, 1], base, wear, dust, micro } = input
  check(field)
  if (!Number.isInteger(size) || size < 16 || size > 2048) fail('expected integer texture size 16..2048')
  if (!Array.isArray(repeat) || repeat.length !== 2 || ![...repeat].every((n) => gpuNumber(n) && Math.fround(n) > 0))
    fail('invalid UV repeat')
  if (
    ![base, wear, dust].every((m) => m && unit(m.metalness) && unit(m.roughness)) ||
    !unit(wear.amount) ||
    !unit(dust.amount)
  )
    fail('invalid finish or coverage')
  if (!micro || !unit(micro.color) || !unit(micro.roughness) || !unit(micro.normal)) fail('invalid micro response')
  validateLayers(input, fail)
  const data = bake(T, input, tint)
  const owned = new Set<any>()
  function release() {
    for (const texture of owned) texture.dispose()
  }
  function map(bytes: Uint16Array, space: string) {
    const t = new T.DataTexture(bytes, size, size, T.RGBAFormat, T.HalfFloatType)
    owned.add(t)
    t.addEventListener('dispose', () => owned.delete(t))
    t.wrapS = t.wrapT = T.RepeatWrapping
    t.magFilter = T.LinearFilter
    t.minFilter = T.LinearMipmapLinearFilter
    t.generateMipmaps = true
    t.colorSpace = space
    t.repeat.set(...repeat)
    t.updateMatrix()
    t.needsUpdate = true
    return t
  }
  try {
    const color = map(data.color, T.LinearSRGBColorSpace)
    const response = map(data.response, T.NoColorSpace)
    const normal = map(data.normal, T.NoColorSpace)
    const film = data.film ? map(data.film, T.NoColorSpace) : null
    const material = new T.MeshPhysicalMaterial({
      map: color,
      roughnessMap: response,
      metalnessMap: response,
      normalMap: normal,
      ...(film ? { clearcoatMap: film, clearcoatRoughnessMap: film, clearcoat: 1, clearcoatRoughness: 1 } : {}),
      roughness: 1,
      metalness: 1
    })
    material.addEventListener('dispose', release)
    const checkedUV = new WeakMap<object, number>()
    const ready = (geometry: any) => {
      if (
        owned.size !== (film ? 4 : 3) ||
        (film && (material.clearcoatMap !== film || material.clearcoatRoughnessMap !== film)) ||
        material.map !== color ||
        material.roughnessMap !== response ||
        material.metalnessMap !== response ||
        material.normalMap !== normal
      )
        fail('disposed or replaced surface maps')
      const uv = geometry?.attributes?.uv
      if (!uv || uv.itemSize !== 2 || uv.count !== geometry.attributes.position?.count || !uv.count)
        fail('expected primary UV coordinates')
      // 实例与重复取帧共用缓冲。普通和交错属性分别以自身和底层缓冲的版本使检查失效。
      const version = uv.data?.version ?? uv.version
      if (version !== undefined && checkedUV.get(uv) === version) return
      for (let i = 0; i < uv.count; i++) {
        if (!gpuNumber(uv.getX(i)) || !gpuNumber(uv.getY(i))) fail('invalid UV coordinates')
      }
      checkedUV.set(uv, version)
    }
    material.onBeforeRender = (_renderer: unknown, _scene: unknown, _camera: unknown, geometry: any) => ready(geometry)
    surfaces.set(material, ready)
    return material
  } catch (error) {
    release()
    throw error
  }
}
