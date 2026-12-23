import { rngStream } from '@framegantry/det'

export type Point3 = readonly [number, number, number]
export type NoiseSpec = { seed: number; size: number; cells: number; octaves: number; gain: number }
export type NoiseField = {
  readonly texture: any
  sampleAt(uvw: Point3): number
  dispose(): void
}

function refuse(message: string): never {
  throw Error('E_NOISE_3D: ' + message)
}

// 格点按轴周期环绕。生成时用平滑权重，读取量化纹理时与 GPU 同样使用线性权重。
function interpolate(grid: Float32Array | Uint8Array, n: number, x: number, y: number, z: number, smooth: boolean) {
  const i = Math.floor(x),
    j = Math.floor(y),
    k = Math.floor(z)
  const a = (i + n) % n,
    b = (j + n) % n,
    c = (k + n) % n
  const dx = ((a + 1) % n) - a,
    dy = (((b + 1) % n) - b) * n,
    dz = (((c + 1) % n) - c) * n * n
  const o = a + n * (b + n * c)
  const weight = (t: number) => (smooth ? t * t * (3 - 2 * t) : t)
  const u = weight(x - i),
    v = weight(y - j),
    w = weight(z - k)
  const row = (p: number) => grid[p]! * (1 - u) + grid[p + dx]! * u
  const plane = (p: number) => row(p) * (1 - v) + row(p + dy) * v
  return plane(o) * (1 - w) + plane(o + dz) * w
}

function bake(spec: NoiseSpec) {
  const { seed, size, cells, octaves, gain } = spec
  if (
    !Number.isSafeInteger(seed) ||
    !Number.isInteger(size) ||
    size < 2 ||
    size > 256 ||
    !Number.isInteger(cells) ||
    cells < 1 ||
    !Number.isInteger(octaves) ||
    octaves < 1 ||
    cells * 2 ** octaves > size ||
    !Number.isFinite(gain) ||
    gain <= 0 ||
    gain > 1
  )
    refuse('expected integer seed, size 2..256, positive cells/octaves, two samples per cell and gain in (0,1]')
  const out = new Float32Array(size ** 3)
  let amp = 1,
    total = 0
  for (let layer = 0; layer < octaves; layer++) {
    const n = cells * 2 ** layer
    const stream = rngStream(seed, 'noise3d:' + seed + ':' + layer)
    const grid = Float32Array.from({ length: n ** 3 }, (_, i) => stream.at(i))
    const scale = n / size
    let index = 0
    for (let z = 0; z < size; z++)
      for (let y = 0; y < size; y++)
        for (let x = 0; x < size; x++) {
          out[index] =
            out[index]! + amp * interpolate(grid, n, (x + 0.5) * scale, (y + 0.5) * scale, (z + 0.5) * scale, true)
          index++
        }
    total += amp
    amp *= gain
  }
  return Uint8Array.from(out, (v) => Math.round(255 * Math.min(1, v / total)))
}

export function fieldRegistry(T: any, retain?: (resource: { dispose(): void }) => void) {
  const active = new WeakMap<NoiseField, { bytes: Uint8Array; size: number }>()
  function check(field: NoiseField) {
    const source = active.get(field)
    if (!source) refuse('foreign or disposed field')
    // 纹理只读借出。替换数据或采样方式会破坏 CPU 与 GPU 的坐标约定。
    const t = field.texture
    if (
      t.image?.data !== source.bytes ||
      t.image.width !== source.size ||
      t.image.height !== source.size ||
      t.image.depth !== source.size ||
      t.format !== T.RedFormat ||
      t.type !== T.UnsignedByteType ||
      t.wrapS !== T.RepeatWrapping ||
      t.wrapT !== T.RepeatWrapping ||
      t.wrapR !== T.RepeatWrapping ||
      t.magFilter !== T.LinearFilter ||
      t.minFilter !== T.LinearFilter ||
      t.unpackAlignment !== 1 ||
      t.colorSpace !== T.NoColorSpace ||
      t.flipY
    )
      refuse('modified texture')
  }
  function noise3d(input: NoiseSpec): NoiseField {
    if (!retain || !input) refuse('expected mounted owner and noise options')
    const bytes = bake(input)
    const size = input.size
    const texture = new T.Data3DTexture(bytes, size, size, size)
    texture.type = T.UnsignedByteType
    texture.format = T.RedFormat
    texture.wrapS = texture.wrapT = texture.wrapR = T.RepeatWrapping
    texture.magFilter = texture.minFilter = T.LinearFilter
    texture.generateMipmaps = false
    texture.unpackAlignment = 1
    texture.colorSpace = T.NoColorSpace
    texture.needsUpdate = true
    const coordinate = (v: number) => (v - Math.floor(v)) * size - 0.5
    const field = Object.freeze({
      texture,
      sampleAt(uvw: Point3) {
        check(field)
        if (!Array.isArray(uvw) || uvw.length !== 3 || ![...uvw].every(Number.isFinite)) refuse('finite uvw required')
        return interpolate(bytes, size, coordinate(uvw[0]), coordinate(uvw[1]), coordinate(uvw[2]), false) / 255
      },
      dispose() {
        if (active.has(field)) texture.dispose()
      }
    })
    texture.addEventListener('dispose', () => active.delete(field))
    active.set(field, { bytes, size })
    try {
      retain(texture)
    } catch (error) {
      field.dispose()
      throw error
    }
    return field
  }
  return { check, noise3d }
}
