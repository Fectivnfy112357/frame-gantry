/**
 * 实体网格内核：三角面 + 顶点法线 + 米制 UV。
 *
 * 为什么是三角汤而不是半边网格：这一层只服务「软件光栅 + 诊断」，两者都只读三角形；
 * 半边结构要到编辑/细分才划算，本包不做。共享边的信息由 diagnose 按顶点位置焊接后现算。
 *
 * 约定：Y 轴向上，单位米，原语以自身包围盒中心为原点（摆放由 assembly 用关系解算，
 * 原语层不认识「地面」）。
 */

export interface Mesh {
  /** 顶点坐标 xyz 平铺 */
  p: number[]
  /** 顶点法线 xyz 平铺（单位向量） */
  n: number[]
  /** 顶点 UV 平铺，单位米（贴图密度诊断直接按米算） */
  uv: number[]
  /** 三角形顶点索引 */
  tri: number[]
  /** 每个三角形的材质键（look 名） */
  mat: string[]
  /** 1 = 顶点法线插值（光滑），0 = 面法线（硬边） */
  smooth: number[]
  /** 1 = 双面可见（玻璃这类薄片），0 = 单面 */
  double: number[]
  tags: Record<string, unknown>
}

export type Vec3 = [number, number, number]

export interface Bounds {
  min: Vec3
  max: Vec3
}

export interface Placement {
  t?: Vec3
  /** 偏航（绕 Y，度）：0 时正面朝 +Z */
  yaw?: number
  /** 俯仰（绕 X，度）：正值为抬头（+Z 方向抬起） */
  pitch?: number
  /** 横滚（绕 Z，度）：正值为向 +X 倾 */
  roll?: number
  /** 均匀缩放 */
  s?: number
  /** 非均匀缩放（在旋转前施加），用于「拉伸到跨度」 */
  stretch?: Vec3
}

export function meshNew(tags: Record<string, unknown> = {}): Mesh {
  return { p: [], n: [], uv: [], tri: [], mat: [], smooth: [], double: [], tags }
}

export function pushVert(m: Mesh, x: number, y: number, z: number, nx: number, ny: number, nz: number, u: number, v: number): number {
  m.p.push(x, y, z)
  m.n.push(nx, ny, nz)
  m.uv.push(u, v)
  return m.p.length / 3 - 1
}

export function pushTri(m: Mesh, a: number, b: number, c: number, mat: string, smooth: number, dbl = 0): void {
  m.tri.push(a, b, c)
  m.mat.push(mat)
  m.smooth.push(smooth)
  m.double.push(dbl)
}

function cross(ax: number, ay: number, az: number, bx: number, by: number, bz: number): Vec3 {
  return [ay * bz - az * by, az * bx - ax * bz, ax * by - ay * bx]
}

/**
 * 加一个三角形，并按给定法线把绕向摆正（逆时针 = 法线朝外）。
 * 绕向摆正放在核心里做，是为了让「法线一致」这条不变量在几何生成阶段就成立，
 * 而不是靠诊断事后挑错。
 */
export function addTri(
  m: Mesh,
  P0: Vec3, P1: Vec3, P2: Vec3,
  N0: Vec3, N1: Vec3, N2: Vec3,
  UV0: [number, number], UV1: [number, number], UV2: [number, number],
  mat: string, smooth = 1, dbl = 0
): void {
  const e1 = [P1[0] - P0[0], P1[1] - P0[1], P1[2] - P0[2]]
  const e2 = [P2[0] - P0[0], P2[1] - P0[1], P2[2] - P0[2]]
  const g = cross(e1[0], e1[1], e1[2], e2[0], e2[1], e2[2])
  // 零面积三角形（钳制后共线、极点扇）一律不落库：它没有法线，会污染法线一致性判据
  if (Math.hypot(g[0], g[1], g[2]) < 1e-10) return
  const ref = [N0[0] + N1[0] + N2[0], N0[1] + N1[1] + N2[1], N0[2] + N1[2] + N2[2]]
  const d = g[0] * ref[0] + g[1] * ref[1] + g[2] * ref[2]
  if (d < 0) {
    const a = pushVert(m, P0[0], P0[1], P0[2], N0[0], N0[1], N0[2], UV0[0], UV0[1])
    const c = pushVert(m, P2[0], P2[1], P2[2], N2[0], N2[1], N2[2], UV2[0], UV2[1])
    const b = pushVert(m, P1[0], P1[1], P1[2], N1[0], N1[1], N1[2], UV1[0], UV1[1])
    pushTri(m, a, c, b, mat, smooth, dbl)
    return
  }
  const a = pushVert(m, P0[0], P0[1], P0[2], N0[0], N0[1], N0[2], UV0[0], UV0[1])
  const b = pushVert(m, P1[0], P1[1], P1[2], N1[0], N1[1], N1[2], UV1[0], UV1[1])
  const c = pushVert(m, P2[0], P2[1], P2[2], N2[0], N2[1], N2[2], UV2[0], UV2[1])
  pushTri(m, a, b, c, mat, smooth, dbl)
}

export interface QuadFace {
  /** 四个角，逆时针从外侧看 */
  p: [Vec3, Vec3, Vec3, Vec3]
  n?: [Vec3, Vec3, Vec3, Vec3]
  uv?: [[number, number], [number, number], [number, number], [number, number]]
}

export function addQuad(m: Mesh, f: QuadFace, mat: string, smooth = 0, dbl = 0): void {
  const p = f.p
  let n = f.n
  if (!n) {
    const e1 = [p[1][0] - p[0][0], p[1][1] - p[0][1], p[1][2] - p[0][2]]
    const e2 = [p[3][0] - p[0][0], p[3][1] - p[0][1], p[3][2] - p[0][2]]
    const g = cross(e1[0], e1[1], e1[2], e2[0], e2[1], e2[2])
    const l = Math.hypot(g[0], g[1], g[2]) || 1
    const nn: Vec3 = [g[0] / l, g[1] / l, g[2] / l]
    n = [nn, nn, nn, nn]
  }
  const uv = f.uv ?? [[0, 0], [1, 0], [1, 1], [0, 1]]
  addTri(m, p[0], p[1], p[2], n[0], n[1], n[2], uv[0], uv[1], uv[2], mat, smooth, dbl)
  addTri(m, p[0], p[2], p[3], n[0], n[2], n[3], uv[0], uv[2], uv[3], mat, smooth, dbl)
}

export function bounds(m: Mesh): Bounds {
  const min: Vec3 = [Infinity, Infinity, Infinity]
  const max: Vec3 = [-Infinity, -Infinity, -Infinity]
  for (let i = 0; i < m.p.length; i += 3) {
    for (let k = 0; k < 3; k++) {
      const v = m.p[i + k]
      if (v < min[k]) min[k] = v
      if (v > max[k]) max[k] = v
    }
  }
  return { min, max }
}

export function boundsCenter(b: Bounds): Vec3 {
  return [(b.min[0] + b.max[0]) / 2, (b.min[1] + b.max[1]) / 2, (b.min[2] + b.max[2]) / 2]
}

export function boundsSize(b: Bounds): Vec3 {
  return [b.max[0] - b.min[0], b.max[1] - b.min[1], b.max[2] - b.min[2]]
}

function rotY(p: Vec3, rad: number): Vec3 {
  const c = Math.cos(rad), s = Math.sin(rad)
  return [p[0] * c + p[2] * s, p[1], -p[0] * s + p[2] * c]
}
function rotX(p: Vec3, rad: number): Vec3 {
  const c = Math.cos(rad), s = Math.sin(rad)
  return [p[0], p[1] * c - p[2] * s, p[1] * s + p[2] * c]
}
function rotZ(p: Vec3, rad: number): Vec3 {
  const c = Math.cos(rad), s = Math.sin(rad)
  return [p[0] * c - p[1] * s, p[0] * s + p[1] * c, p[2]]
}

export const DEG = Math.PI / 180

/** 就地施加 TRS（旋转顺序 Y → X → Z，先缩放后旋转）。负缩放会翻转绕向，这里顺手把三角形翻回来。 */
export function transformMesh(m: Mesh, pl: Placement): Mesh {
  const yaw = (pl.yaw ?? 0) * DEG
  const pitch = (pl.pitch ?? 0) * DEG
  const roll = (pl.roll ?? 0) * DEG
  const s = pl.s ?? 1
  const st = pl.stretch ?? [1, 1, 1]
  const t = pl.t ?? [0, 0, 0]
  const flip = (st[0] * st[1] * st[2] * s * s * s) < 0
  for (let i = 0; i < m.p.length; i += 3) {
    let x = m.p[i] * st[0] * s
    let y = m.p[i + 1] * st[1] * s
    let z = m.p[i + 2] * st[2] * s
    let p: Vec3 = [x, y, z]
    p = rotY(p, yaw)
    p = rotX(p, pitch)
    p = rotZ(p, roll)
    m.p[i] = p[0] + t[0]
    m.p[i + 1] = p[1] + t[1]
    m.p[i + 2] = p[2] + t[2]
  }
  const inv: Vec3 = [1 / (st[0] || 1), 1 / (st[1] || 1), 1 / (st[2] || 1)]
  for (let i = 0; i < m.n.length; i += 3) {
    let n: Vec3 = [m.n[i] * inv[0], m.n[i + 1] * inv[1], m.n[i + 2] * inv[2]]
    n = rotY(n, yaw)
    n = rotX(n, pitch)
    n = rotZ(n, roll)
    const l = Math.hypot(n[0], n[1], n[2]) || 1
    m.n[i] = n[0] / l
    m.n[i + 1] = n[1] / l
    m.n[i + 2] = n[2] / l
  }
  if (flip) {
    for (let i = 0; i < m.tri.length; i += 3) {
      const b = m.tri[i + 1]
      m.tri[i + 1] = m.tri[i + 2]
      m.tri[i + 2] = b
      // 顶点法线也跟着翻，避免「绕向对了、法线反了」
      for (const vi of [m.tri[i + 1], m.tri[i + 2]]) {
        m.n[vi * 3] = -m.n[vi * 3]
        m.n[vi * 3 + 1] = -m.n[vi * 3 + 1]
        m.n[vi * 3 + 2] = -m.n[vi * 3 + 2]
      }
    }
  }
  return m
}

export function translateMesh(m: Mesh, t: Vec3): Mesh {
  return transformMesh(m, { t })
}

export function cloneMesh(m: Mesh): Mesh {
  return {
    p: m.p.slice(), n: m.n.slice(), uv: m.uv.slice(), tri: m.tri.slice(),
    mat: m.mat.slice(), smooth: m.smooth.slice(), double: m.double.slice(), tags: { ...m.tags }
  }
}

/** 把 src 合并进 dst（索引整体平移）。材质键原样保留。 */
export function mergeMesh(dst: Mesh, src: Mesh): Mesh {
  const off = dst.p.length / 3
  for (const v of src.p) dst.p.push(v)
  for (const v of src.n) dst.n.push(v)
  for (const v of src.uv) dst.uv.push(v)
  for (let i = 0; i < src.tri.length; i += 3) {
    dst.tri.push(src.tri[i] + off, src.tri[i + 1] + off, src.tri[i + 2] + off)
  }
  for (const s of src.mat) dst.mat.push(s)
  for (const s of src.smooth) dst.smooth.push(s)
  for (const s of src.double) dst.double.push(s)
  return dst
}

/** 按位置焊接顶点（诊断用）：返回 位置键 → 顶点组，以及焊接后的索引映射。 */
export function weld(m: Mesh, eps = 1e-5): { map: number[]; groups: number[][] } {
  const key = (i: number): string => {
    const q = (v: number): number => Math.round(v / eps)
    return q(m.p[i * 3]) + ',' + q(m.p[i * 3 + 1]) + ',' + q(m.p[i * 3 + 2])
  }
  const byKey = new Map<string, number>()
  const map: number[] = []
  const groups: number[][] = []
  const count = m.p.length / 3
  for (let i = 0; i < count; i++) {
    const k = key(i)
    let g = byKey.get(k)
    if (g === undefined) {
      g = groups.length
      byKey.set(k, g)
      groups.push([])
    }
    groups[g].push(i)
    map.push(g)
  }
  return { map, groups }
}

export interface MeshStats {
  vertices: number
  triangles: number
  area: number
  bbox: Bounds
}

export function meshStats(m: Mesh): MeshStats {
  let area = 0
  for (let i = 0; i < m.tri.length; i += 3) {
    const a = m.tri[i] * 3, b = m.tri[i + 1] * 3, c = m.tri[i + 2] * 3
    const e1 = [m.p[b] - m.p[a], m.p[b + 1] - m.p[a + 1], m.p[b + 2] - m.p[a + 2]]
    const e2 = [m.p[c] - m.p[a], m.p[c + 1] - m.p[a + 1], m.p[c + 2] - m.p[a + 2]]
    const g = cross(e1[0], e1[1], e1[2], e2[0], e2[1], e2[2])
    area += Math.hypot(g[0], g[1], g[2]) / 2
  }
  return { vertices: m.p.length / 3, triangles: m.tri.length / 3, area, bbox: bounds(m) }
}

/** 面几何法线（由绕向决定），诊断里与顶点法线比对。 */
export function faceNormal(m: Mesh, triIndex: number): Vec3 {
  const a = m.tri[triIndex * 3] * 3, b = m.tri[triIndex * 3 + 1] * 3, c = m.tri[triIndex * 3 + 2] * 3
  const e1 = [m.p[b] - m.p[a], m.p[b + 1] - m.p[a + 1], m.p[b + 2] - m.p[a + 2]]
  const e2 = [m.p[c] - m.p[a], m.p[c + 1] - m.p[a + 1], m.p[c + 2] - m.p[a + 2]]
  const g = cross(e1[0], e1[1], e1[2], e2[0], e2[1], e2[2])
  const l = Math.hypot(g[0], g[1], g[2]) || 1
  return [g[0] / l, g[1] / l, g[2] / l]
}

export function aabbOverlap(a: Bounds, b: Bounds, tol = 1e-4): boolean {
  for (let k = 0; k < 3; k++) {
    if (a.max[k] - tol <= b.min[k] || b.max[k] - tol <= a.min[k]) return false
  }
  return true
}

export function aabbOverlapVolume(a: Bounds, b: Bounds): number {
  let vol = 1
  for (let k = 0; k < 3; k++) {
    const lo = Math.max(a.min[k], b.min[k])
    const hi = Math.min(a.max[k], b.max[k])
    if (hi <= lo) return 0
    vol *= hi - lo
  }
  return vol
}

/**
 * T 型接缝缝合：布尔的切口两侧由不同平面各自切出，边上会出现「一侧密、一侧疏」，
 * 拓扑上是开边。这里把所有落在开边上的顶点插进去，把边补成同密度。
 *
 * 它是布尔收尾的一部分，不是诊断的替代：诊断仍会独立检查闭合性，缝合漏了就会报出来。
 */
export function stitchTJunctions(m: Mesh, eps = 2e-4, passes = 4): Mesh {
  let cur = m
  for (let i = 0; i < passes; i++) {
    const next = stitchOnce(cur, eps)
    if (next === cur) break
    cur = next
  }
  return cur
}

function stitchOnce(m: Mesh, eps: number): Mesh {
  const { map, groups } = weld(m, 1e-5)
  const gp: Vec3[] = groups.map((g) => [m.p[g[0] * 3], m.p[g[0] * 3 + 1], m.p[g[0] * 3 + 2]])
  const triCount = m.tri.length / 3
  const usage = new Map<string, number>()
  const key = (a: number, b: number): string => (a < b ? a + '_' + b : b + '_' + a)
  const triG: number[][] = []
  for (let t = 0; t < triCount; t++) {
    const g = [map[m.tri[t * 3]], map[m.tri[t * 3 + 1]], map[m.tri[t * 3 + 2]]]
    triG.push(g)
    for (let k = 0; k < 3; k++) {
      const e = key(g[k], g[(k + 1) % 3])
      usage.set(e, (usage.get(e) ?? 0) + 1)
    }
  }
  const onEdge: (number[] | null)[][] = []
  let anySplit = false
  for (let t = 0; t < triCount; t++) {
    const per: (number[] | null)[] = [null, null, null]
    for (let k = 0; k < 3; k++) {
      const ga = triG[t][k], gb = triG[t][(k + 1) % 3]
      if ((usage.get(key(ga, gb)) ?? 0) !== 1) continue
      const A = gp[ga], B = gp[gb]
      const ab: Vec3 = [B[0] - A[0], B[1] - A[1], B[2] - A[2]]
      const len2 = ab[0] * ab[0] + ab[1] * ab[1] + ab[2] * ab[2]
      if (len2 < 1e-12) continue
      const hits: { t: number; g: number }[] = []
      for (let g = 0; g < gp.length; g++) {
        if (g === ga || g === gb) continue
        const P = gp[g]
        const ap: Vec3 = [P[0] - A[0], P[1] - A[1], P[2] - A[2]]
        const tt = (ap[0] * ab[0] + ap[1] * ab[1] + ap[2] * ab[2]) / len2
        if (tt <= 1e-6 || tt >= 1 - 1e-6) continue
        const px = A[0] + ab[0] * tt, py = A[1] + ab[1] * tt, pz = A[2] + ab[2] * tt
        const d = Math.hypot(P[0] - px, P[1] - py, P[2] - pz)
        if (d > eps) continue
        hits.push({ t: tt, g })
      }
      if (hits.length === 0) continue
      hits.sort((a, b) => a.t - b.t)
      per[k] = hits.map((h) => h.g)
      anySplit = true
    }
    onEdge.push(per)
  }
  if (!anySplit) return m
  const out = meshNew(m.tags)
  for (let t = 0; t < triCount; t++) {
    const per = onEdge[t]
    const mat = m.mat[t]
    const sm = m.smooth[t]
    const dbl = m.double[t]
    const ring: { g: number; p: Vec3; n: Vec3; uv: [number, number] }[] = []
    for (let k = 0; k < 3; k++) {
      const i0 = m.tri[t * 3 + k]
      ring.push({ g: triG[t][k], p: [m.p[i0 * 3], m.p[i0 * 3 + 1], m.p[i0 * 3 + 2]], n: [m.n[i0 * 3], m.n[i0 * 3 + 1], m.n[i0 * 3 + 2]], uv: [m.uv[i0 * 2], m.uv[i0 * 2 + 1]] })
      const extra = per[k]
      if (!extra) continue
      const i1 = m.tri[t * 3 + (k + 1) % 3]
      const A = ring[ring.length - 1]
      const B = { p: [m.p[i1 * 3], m.p[i1 * 3 + 1], m.p[i1 * 3 + 2]] as Vec3, n: [m.n[i1 * 3], m.n[i1 * 3 + 1], m.n[i1 * 3 + 2]] as Vec3, uv: [m.uv[i1 * 2], m.uv[i1 * 2 + 1]] as [number, number] }
      const ab: Vec3 = [B.p[0] - A.p[0], B.p[1] - A.p[1], B.p[2] - A.p[2]]
      const len2 = ab[0] * ab[0] + ab[1] * ab[1] + ab[2] * ab[2] || 1
      for (const g of extra) {
        const P = gp[g]
        const tt = ((P[0] - A.p[0]) * ab[0] + (P[1] - A.p[1]) * ab[1] + (P[2] - A.p[2]) * ab[2]) / len2
        ring.push({
          g,
          p: [A.p[0] + ab[0] * tt, A.p[1] + ab[1] * tt, A.p[2] + ab[2] * tt],
          n: [A.n[0] + (B.n[0] - A.n[0]) * tt, A.n[1] + (B.n[1] - A.n[1]) * tt, A.n[2] + (B.n[2] - A.n[2]) * tt],
          uv: [A.uv[0] + (B.uv[0] - A.uv[0]) * tt, A.uv[1] + (B.uv[1] - A.uv[1]) * tt]
        })
      }
    }
    if (ring.length === 3) {
      for (let i = 1; i < 2; i++) {
        addTri(out, ring[0].p, ring[i].p, ring[i + 1].p, ring[0].n, ring[i].n, ring[i + 1].n, ring[0].uv, ring[i].uv, ring[i + 1].uv, mat, sm, dbl)
      }
      continue
    }
    // 插点会落在三角形自身的边上，从任一原顶点扇出都会得到零面积三角形；
    // 改成从多边形质心扇出，所有面都有面积，边界环与插入点完全一致。
    let cx = 0, cy = 0, cz = 0, nx = 0, ny = 0, nz = 0, uu = 0, vv = 0
    for (const r of ring) {
      cx += r.p[0]; cy += r.p[1]; cz += r.p[2]
      nx += r.n[0]; ny += r.n[1]; nz += r.n[2]
      uu += r.uv[0]; vv += r.uv[1]
    }
    const n = ring.length
    const C: Vec3 = [cx / n, cy / n, cz / n]
    const CN: Vec3 = [nx / n, ny / n, nz / n]
    const CUV: [number, number] = [uu / n, vv / n]
    for (let i = 0; i < n; i++) {
      const a = ring[i], b = ring[(i + 1) % n]
      addTri(out, C, a.p, b.p, CN, a.n, b.n, CUV, a.uv, b.uv, mat, sm, dbl)
    }
  }
  return out
}
