type Point = readonly [number, number, number]
export type WorldFieldSpec = {
  id: string
  space: 'world'
  basis: readonly [Point, Point, Point]
  origin: Point
  spacing: Point
  size: Point
  location: 'center' | 'vertex'
  interpolation: 'linear'
  outside: 'reject' | 'clamp'
  encoding: 'float32'
  times: readonly number[]
  values: ArrayLike<number>
} & ({ components: 1; unit: '1' | 'm' } | { components: 3; unit: 'm/s' })

const axes = [0, 1, 2] as const
function fail(reason: string): never {
  throw Error('E_WORLD_FIELD: ' + reason)
}
const valid = (p: Point) => p?.length === 3 && axes.every((i) => Number.isFinite(p[i]))
const dot = (a: Point, b: Point) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
const cross = (a: Point, b: Point): Point => [
  a[1] * b[2] - a[2] * b[1],
  a[2] * b[0] - a[0] * b[2],
  a[0] * b[1] - a[1] * b[0]
]

/** 栅格按 X、Y、Z、时间由快到慢存储。单层轴不参与域外判断，可把二维场投到世界平面。 */
export function prepareWorldField(spec: WorldFieldSpec) {
  const { values, ...metadata } = spec
  const params = structuredClone(metadata)
  const { id, unit, components, size, spacing, basis, origin, location, times, outside } = params
  if (
    typeof id !== 'string' ||
    !id.trim() ||
    params.space !== 'world' ||
    params.encoding !== 'float32' ||
    params.interpolation !== 'linear' ||
    !['center', 'vertex'].includes(location) ||
    !['reject', 'clamp'].includes(outside) ||
    !((components === 1 && (unit === '1' || unit === 'm')) || (components === 3 && unit === 'm/s'))
  )
    fail('unsupported units, encoding or mapping')
  if (
    !valid(size) ||
    !size.every((n) => Number.isSafeInteger(n) && n > 0) ||
    !valid(origin) ||
    !valid(spacing) ||
    spacing.some((x) => x <= 0) ||
    basis?.length !== 3 ||
    axes.some((i) => !valid(basis[i]))
  )
    fail('invalid shape or world axes')
  const [x, y, z] = basis
  const inverse = [cross(y, z), cross(z, x), cross(x, y)]
  const det = dot(inverse[0]!, x)
  if (!Number.isFinite(det) || det === 0 || inverse.some((row) => !valid(row))) fail('singular basis')
  const [nx, ny, nz] = size
  const cells = nx * ny * nz
  if (
    !times?.length ||
    Array.from(times).some((t, i) => !Number.isFinite(t) || (i > 0 && t <= times[i - 1]!)) ||
    !Number.isSafeInteger(cells * components * times.length) ||
    values?.length !== cells * components * times.length
  )
    fail('invalid samples or time keys')
  const data = Float32Array.from(values, (v) => (Number.isFinite(v) ? v : fail('invalid sample')))
  if (!data.every(Number.isFinite)) fail('sample overflow')
  const version = JSON.stringify([
    'world-field/1',
    id,
    unit,
    components,
    basis,
    origin,
    spacing,
    size,
    location,
    outside,
    times,
    Array.from(data)
  ])
  const bound = (n: number, max: number) => {
    if (!Number.isFinite(n) || (outside === 'reject' && (n < 0 || n > max))) fail('outside field')
    return Math.max(0, Math.min(max, n))
  }
  function atTime(seconds: number) {
    if (!Number.isFinite(seconds)) fail('invalid time')
    if (times.length > 1 && outside === 'reject' && (seconds < times[0]! || seconds > times.at(-1)!))
      fail('outside field')
    const t = Math.max(times[0]!, Math.min(times.at(-1)!, seconds))
    const i = times.findIndex((key) => key >= t)
    if (i < 0) fail('time overflow')
    const a = (i ? i - 1 : 0) * cells * components,
      b = i * cells * components
    const f = i ? (t - times[i - 1]!) / (times[i]! - times[i - 1]!) : 0
    if (!Number.isFinite(f)) fail('time overflow')
    return (k: number) => Math.fround(data[a + k]! * (1 - f) + data[b + k]! * f)
  }
  function sampleAt(position: Point, seconds: number): number | [number, number, number] {
    if (!valid(position)) fail('invalid world point')
    const read = atTime(seconds)
    const p = position.map((v, i) => v - origin[i]!) as [number, number, number]
    const grid = axes.map((i) => {
      const n = size[i]
      if (n === 1) return { a: 0, b: 0, f: 0 }
      const raw = dot(inverse[i]!, p) / det / spacing[i]
      const coord = location === 'center' ? Math.max(0, Math.min(n - 1, bound(raw, n) - 0.5)) : bound(raw, n - 1)
      const a = Math.floor(coord)
      return { a, b: Math.min(n - 1, a + 1), f: coord - a }
    })
    function channel(c: number) {
      let result = 0
      for (let k = 0; k < 8; k++) {
        let weight = 1,
          offset = 0
        for (const axis of axes) {
          const { a, b, f } = grid[axis]!
          const high = k & (1 << axis)
          weight *= high ? f : 1 - f
          offset += (high ? b : a) * [1, nx, nx * ny][axis]!
        }
        if (weight) result += weight * read(offset * components + c)
      }
      return result
    }
    return components === 1 ? channel(0) : [channel(0), channel(1), channel(2)]
  }
  function textureAt(seconds: number) {
    const read = atTime(seconds)
    const rgba = new Float32Array(4 * cells)
    for (let i = 0; i < cells; i++) {
      for (let c = 0; c < components; c++) rgba[i * 4 + c] = read(i * components + c)
      rgba[i * 4 + 3] = 1
    }
    return { width: nx, height: ny, depth: nz, data: rgba, encoding: 'rgba32f', colorSpace: 'none', version }
  }
  return Object.freeze({ id, unit, version, sampleAt, textureAt })
}
