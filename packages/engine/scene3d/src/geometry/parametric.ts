import type { Vec3 } from '@framegantry/schema'

type PatchSpec = {
  segments: readonly [number, number]
  patches?: number
  wrapU?: boolean
  wrapV?: boolean
  flip?: boolean
  position(u: number, v: number, patch: number, i: number, j: number): Readonly<Vec3>
}
function refuse(detail: string): never {
  throw Error('E_PARAMETRIC: ' + detail)
}

// 同一条接缝两侧纹理坐标不同，面积法线必须共享。仅按显式周期和整边收束认同源，
// 不能按空间距离焊接，否则一张折叠曲面会错误地与接触的另一张曲面连起来。
export function parametricGeometry(T: any, input: PatchSpec) {
  if (!Array.isArray(input?.segments) || input.segments.length !== 2 || typeof input.position !== 'function')
    refuse('expected two segment counts and a position function')
  const [nu, nv] = input.segments
  const { patches = 1, wrapU = false, wrapV = false, flip = false } = input
  if (
    ![wrapU, wrapV, flip].every((v) => typeof v === 'boolean') ||
    ![nu, nv, patches].every((n) => Number.isSafeInteger(n) && n >= 1) ||
    (wrapU && nu < 3) ||
    (wrapV && nv < 3)
  )
    refuse('invalid subdivision or closure')
  const stride = nu + 1,
    size = stride * (nv + 1),
    count = size * patches,
    slots = nu * nv * patches * 6
  if (!Number.isSafeInteger(count) || count * 3 > 0xffffffff || slots > 0xffffffff) refuse('buffer address overflow')
  const xyz = new Float32Array(count * 3),
    uv = new Float32Array(count * 2),
    normals = new Float32Array(count * 3)
  const index = count <= 65535 ? new Uint16Array(slots) : new Uint32Array(slots)
  const source = new Uint32Array(size),
    sum = new Float64Array(size * 3)
  const a = new T.Vector3(),
    b = new T.Vector3(),
    c = new T.Vector3()
  let cursor = 0
  for (let part = 0; part < patches; part++) {
    sum.fill(0)
    const offset = part * size
    for (let j = 0; j <= nv; j++)
      for (let i = 0; i <= nu; i++) {
        const k = j * stride + i,
          n = offset + k
        const base = (wrapV && j === nv ? 0 : j) * stride + (wrapU && i === nu ? 0 : i)
        source[k] = base
        uv[n * 2] = i / nu
        uv[n * 2 + 1] = j / nv
        if (k === base) {
          const p = input.position(i / nu, j / nv, part, i, j)
          if (
            !Array.isArray(p) ||
            p.length !== 3 ||
            ![p[0], p[1], p[2]].every((x) => Number.isFinite(x) && Number.isFinite(Math.fround(x)))
          )
            refuse('invalid coordinates at ' + [part, i, j].join(','))
          xyz.set(p, 3 * n)
        } else xyz.copyWithin(3 * n, 3 * (offset + base), 3 * (offset + base + 1))
      }
    function pole(start: number, step: number, segments: number) {
      a.fromArray(xyz, 3 * (offset + start))
      for (let i = 1; i <= segments; i++) {
        if (!a.equals(b.fromArray(xyz, 3 * (offset + start + i * step)))) return
      }
      const first = source[start]!
      for (let i = 1; i <= segments; i++) source[start + i * step] = first
    }
    if (!wrapV) {
      pole(0, 1, nu)
      pole(stride * nv, 1, nu)
    }
    if (!wrapU) {
      pole(0, stride, nv)
      pole(nu, stride, nv)
    }
    function triangle(i: number, j: number, k: number) {
      if (flip) [j, k] = [k, j]
      const p = source[i]!,
        q = source[j]!,
        r = source[k]!
      if (p === q || q === r || p === r) return
      a.fromArray(xyz, 3 * (offset + i))
      b.fromArray(xyz, 3 * (offset + j)).sub(a)
      c.fromArray(xyz, 3 * (offset + k)).sub(a)
      b.cross(c)
      if (!b.lengthSq()) refuse('collapsed triangle at patch ' + part)
      for (const n of [p, q, r]) {
        sum[3 * n] = sum[3 * n]! + b.x
        sum[3 * n + 1] = sum[3 * n + 1]! + b.y
        sum[3 * n + 2] = sum[3 * n + 2]! + b.z
      }
      index[cursor++] = offset + i
      index[cursor++] = offset + j
      index[cursor++] = offset + k
    }
    for (let j = 0; j < nv; j++)
      for (let i = 0; i < nu; i++) {
        const k = j * stride + i
        triangle(k, k + 1, k + stride + 1)
        triangle(k, k + stride + 1, k + stride)
      }
    for (let i = 0; i < size; i++) {
      a.fromArray(sum, source[i]! * 3)
      if (!a.lengthSq()) refuse('undefined normal at patch ' + part)
      a.normalize().toArray(normals, 3 * (offset + i))
    }
  }
  const g = new T.BufferGeometry()
  g.setAttribute('position', new T.BufferAttribute(xyz, 3))
  g.setAttribute('normal', new T.BufferAttribute(normals, 3))
  g.setAttribute('uv', new T.BufferAttribute(uv, 2))
  g.setIndex(new T.BufferAttribute(index.subarray(0, cursor), 1))
  g.computeBoundingBox()
  g.computeBoundingSphere()
  return g
}
