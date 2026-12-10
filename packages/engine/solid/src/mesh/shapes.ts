/**
 * 参数化原语 + 修改器栈。
 *
 * 每个原语都从「语义参数」生成三角形：盒（可圆角）、旋转体（剖面轮廓绕 Y 轴）、
 * 放样（若干截面的桥接）、挤出（二维轮廓沿 Z 挤出，可倒角）、环（轮胎/护圈）。
 * 修改器栈按书写顺序施加，倒角通过重生成实现（盒→圆角盒、柱→圆缘、棱柱→倒角棱柱），
 * 阵列/镜像/布尔是网格级操作。这条分工写在这里，是为了让「倒角到底改的是什么」只有一份答案。
 */
import type { Bounds, Mesh, Vec3 } from './mesh.ts'
import {
  addQuad, addTri, cloneMesh, mergeMesh, meshNew, transformMesh, bounds, stitchTJunctions
} from './mesh.ts'

export interface OutlineDoc {
  kind: 'rect' | 'roundedRect' | 'circle'
  size?: [number, number]
  radius?: number
}

export type ShapeDoc =
  | { kind: 'box'; size: [number, number, number]; radius?: number; segments?: number }
  | { kind: 'cylinder'; radius: number; height: number; radiusTop?: number; rim?: number; segments?: number }
  | { kind: 'revolve'; profile: [number, number][]; segments?: number }
  | { kind: 'loft'; sections: { y: number; size: [number, number]; radius?: number }[]; segments?: number }
  | { kind: 'extrude'; outline: OutlineDoc; depth: number; rim?: number; segments?: number }
  | { kind: 'torus'; radius: number; tube: number; segments?: number; tubeSegments?: number }

export type ModDoc =
  | { kind: 'bevel'; radius: number; segments?: number }
  | { kind: 'array'; axis: 'x' | 'y' | 'z'; count: number; pitch: number }
  | { kind: 'mirror'; axis: 'x' | 'z'; gap?: number }
  | { kind: 'subtract'; cut: ShapeDoc }

export interface BuildResult {
  mesh: Mesh
  /** 降级记录：门禁之外，内容作者要知道「这条修改器没生效」 */
  warnings: string[]
}

/** 二维轮廓点（逆时针，XY 平面）。 */
export type Ring = [number, number][]

export function outlinePoints(o: OutlineDoc, inset = 0): Ring {
  const seg = 6
  const k = 1
  if (o.kind === 'circle') {
    const r = Math.max(0.001, (o.size?.[0] ?? 1) / 2 - inset)
    const pts: Ring = []
    const n = 40
    for (let i = 0; i < n; i++) {
      const a = (i / n) * Math.PI * 2
      pts.push([Math.cos(a) * r * k, Math.sin(a) * r * k])
    }
    return pts
  }
  const w = (o.size?.[0] ?? 1) / 2
  const h = (o.size?.[1] ?? 1) / 2
  const hw = Math.max(0.001, w - inset)
  const hh = Math.max(0.001, h - inset)
  const r0 = o.kind === 'roundedRect' ? Math.max(0, Math.min(o.radius ?? 0, Math.min(w, h) * 0.999)) : 0
  const r = Math.max(0, r0 - inset * (r0 > 0 ? 1 : 0))
  if (r <= 1e-6) {
    return [[-hw, -hh], [hw, -hh], [hw, hh], [-hw, hh]]
  }
  const pts: Ring = []
  const corners: [number, number, number][] = [
    [hw - r, hh - r, 0],
    [-hw + r, hh - r, Math.PI / 2],
    [-hw + r, -hh + r, Math.PI],
    [hw - r, -hh + r, Math.PI * 1.5]
  ]
  for (const [cx, cy, a0] of corners) {
    for (let i = 0; i <= seg; i++) {
      const a = a0 + (i / seg) * (Math.PI / 2)
      pts.push([cx + Math.cos(a) * r, cy + Math.sin(a) * r])
    }
  }
  return pts
}

export function plainBox(size: Vec3, mat: string): Mesh {
  const m = meshNew()
  const hx = size[0] / 2, hy = size[1] / 2, hz = size[2] / 2
  const F: [Vec3, Vec3, Vec3, Vec3][] = [
    [[-hx, -hy, hz], [hx, -hy, hz], [hx, hy, hz], [-hx, hy, hz]],
    [[hx, -hy, -hz], [-hx, -hy, -hz], [-hx, hy, -hz], [hx, hy, -hz]],
    [[hx, -hy, hz], [hx, -hy, -hz], [hx, hy, -hz], [hx, hy, hz]],
    [[-hx, -hy, -hz], [-hx, -hy, hz], [-hx, hy, hz], [-hx, hy, -hz]],
    [[-hx, hy, hz], [hx, hy, hz], [hx, hy, -hz], [-hx, hy, -hz]],
    [[-hx, -hy, -hz], [hx, -hy, -hz], [hx, -hy, hz], [-hx, -hy, hz]]
  ]
  const N: Vec3[] = [[0, 0, 1], [0, 0, -1], [1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0]]
  for (let i = 0; i < F.length; i++) {
    const f = F[i]
    const n = N[i]
    // 面内 UV 基：v 取世界 Y（竖面）或 -Z（水平面），u = v × n。
    // 这样从面外侧看，u 朝右、v 朝上，贴花（招牌文字）不会被镜像。
    const vv: Vec3 = Math.abs(n[1]) > 0.9 ? [0, 0, -1] : [0, 1, 0]
    const uu: Vec3 = [vv[1] * n[2] - vv[2] * n[1], vv[2] * n[0] - vv[0] * n[2], vv[0] * n[1] - vv[1] * n[0]]
    const uvq = (p: Vec3): [number, number] => [
      p[0] * uu[0] + p[1] * uu[1] + p[2] * uu[2],
      p[0] * vv[0] + p[1] * vv[1] + p[2] * vv[2]
    ]
    addQuad(m, { p: [f[0], f[1], f[2], f[3]], uv: [uvq(f[0]), uvq(f[1]), uvq(f[2]), uvq(f[3])] }, mat, 0)
  }
  return m
}

/** 圆角盒：外立方体采样后向内核夹紧、沿偏移方向推出半径（Minkowski 近似）。 */
export function roundedBox(size: Vec3, radius: number, segments: number, mat: string): Mesh {
  const hx = size[0] / 2, hy = size[1] / 2, hz = size[2] / 2
  const rr = Math.min(radius, Math.min(hx, hy, hz) * 0.999)
  if (rr <= 1e-6) return plainBox(size, mat)
  const m = meshNew()
  const C = [hx - rr, hy - rr, hz - rr]
  const H = [hx, hy, hz]
  const n = Math.max(3, Math.min(16, Math.round(segments)))
  const faces: [number, number][] = [[0, 1], [0, -1], [1, 1], [1, -1], [2, 1], [2, -1]]
  const clamp = (v: number, c: number): number => Math.max(-c, Math.min(c, v))
  for (const [axis, sign] of faces) {
    const ua = (axis + 1) % 3
    const va = (axis + 2) % 3
    const pts: Vec3[][] = []
    const nrm: Vec3[][] = []
    for (let i = 0; i <= n; i++) {
      const rowP: Vec3[] = []
      const rowN: Vec3[] = []
      for (let j = 0; j <= n; j++) {
        const p: Vec3 = [0, 0, 0]
        p[axis] = sign * H[axis]
        p[ua] = (i / n * 2 - 1) * H[ua]
        p[va] = (j / n * 2 - 1) * H[va]
        const q: Vec3 = [clamp(p[0], C[0]), clamp(p[1], C[1]), clamp(p[2], C[2])]
        const d: Vec3 = [p[0] - q[0], p[1] - q[1], p[2] - q[2]]
        const l = Math.hypot(d[0], d[1], d[2])
        let nn: Vec3
        if (l > 1e-9) nn = [d[0] / l, d[1] / l, d[2] / l]
        else {
          nn = [0, 0, 0]
          nn[axis] = sign
        }
        rowP.push([q[0] + nn[0] * rr, q[1] + nn[1] * rr, q[2] + nn[2] * rr])
        rowN.push(nn)
      }
      pts.push(rowP)
      nrm.push(rowN)
    }
    for (let i = 0; i < n; i++) {
      for (let j = 0; j < n; j++) {
        const p = [pts[i][j], pts[i + 1][j], pts[i + 1][j + 1], pts[i][j + 1]]
        const q = [nrm[i][j], nrm[i + 1][j], nrm[i + 1][j + 1], nrm[i][j + 1]]
        const nAxis: Vec3 = [0, 0, 0]
        nAxis[axis] = sign
        const vv: Vec3 = Math.abs(nAxis[1]) > 0.9 ? [0, 0, -1] : [0, 1, 0]
        const uu: Vec3 = [vv[1] * nAxis[2] - vv[2] * nAxis[1], vv[2] * nAxis[0] - vv[0] * nAxis[2], vv[0] * nAxis[1] - vv[1] * nAxis[0]]
        const uvq = (pt: Vec3): [number, number] => [
          pt[0] * uu[0] + pt[1] * uu[1] + pt[2] * uu[2],
          pt[0] * vv[0] + pt[1] * vv[1] + pt[2] * vv[2]
        ]
        addQuad(m, {
          p: [p[0], p[1], p[2], p[3]],
          n: [q[0], q[1], q[2], q[3]],
          uv: [uvq(p[0]), uvq(p[1]), uvq(p[2]), uvq(p[3])]
        }, mat, 1)
      }
    }
  }
  return m
}

/** 旋转体：剖面 [半径, 高度] 自下而上；剖面触轴处自动封口，不触轴时按端面法线补盖。 */
export function revolve(profileIn: [number, number][], segments: number, mat: string, smooth = true, closed = false): Mesh {
  const m = meshNew()
  const S = Math.max(3, Math.round(segments))
  // 剖面上零长度线段会产生退化面（法线为 0），先去重；闭环还要比较首尾
  const profile: [number, number][] = []
  for (const p of profileIn) {
    const last = profile[profile.length - 1]
    if (last && Math.hypot(p[0] - last[0], p[1] - last[1]) < 1e-7) continue
    profile.push(p)
  }
  if (closed && profile.length > 1) {
    const a = profile[0], b = profile[profile.length - 1]
    if (Math.hypot(a[0] - b[0], a[1] - b[1]) < 1e-7) profile.pop()
  }
  const P = profile.length
  if (P < 2) return m
  const segs = closed ? P : P - 1
  // 每段的 2D 外法线（剖面自下而上，外法线 = (dy, -dr)）
  const segN: [number, number][] = []
  for (let i = 0; i < segs; i++) {
    const a = profile[i], b = profile[(i + 1) % P]
    let dr = b[0] - a[0]
    let dy = b[1] - a[1]
    const l = Math.hypot(dr, dy) || 1
    segN.push([dy / l, -dr / l])
  }
  // 折角小于 25° 才混合法线；更尖的转角保持硬边，否则顶点法线会跨过硬边指向背面
  const COS_CREASE = Math.cos(25 * Math.PI / 180)
  const jointN: ([number, number] | null)[] = []
  for (let j = 0; j < P; j++) {
    if (!closed && (j === 0 || j === P - 1)) { jointN.push(null); continue }
    const prev = segN[(j - 1 + segs) % segs]
    const next = segN[j % segs]
    const d = prev[0] * next[0] + prev[1] * next[1]
    if (!smooth || d < COS_CREASE) { jointN.push(null); continue }
    const x = prev[0] + next[0], y = prev[1] + next[1]
    const l = Math.hypot(x, y) || 1
    jointN.push([x / l, y / l])
  }
  const ringPos: [number, number][][] = []
  for (let j = 0; j < P; j++) {
    const [r, y] = profile[j]
    const row: [number, number][] = []
    for (let k = 0; k < S; k++) {
      const a = (k / S) * Math.PI * 2
      row.push([r * Math.cos(a), y, 0] as unknown as [number, number])
    }
    void row
    ringPos.push([])
  }
  const pos: Vec3[][] = []
  for (let j = 0; j < P; j++) {
    const [r, y] = profile[j]
    const row: Vec3[] = []
    for (let k = 0; k < S; k++) {
      const a = (k / S) * Math.PI * 2
      row.push([r * Math.cos(a), y, r * Math.sin(a)])
    }
    pos.push(row)
  }
  const nrmAt = (j: number, k: number, n2: [number, number]): Vec3 => {
    const a = (k / S) * Math.PI * 2
    const l = Math.hypot(n2[0], n2[1]) || 1
    return [(n2[0] / l) * Math.cos(a), n2[1] / l, (n2[0] / l) * Math.sin(a)]
  }
  const uvAt = (r: number, y: number, k: number): [number, number] => [((k / S) * Math.PI * 2) * r, y]
  for (let i = 0; i < segs; i++) {
    const i2 = (i + 1) % P
    const r0 = profile[i][0], r1 = profile[i2][0]
    if (r0 < 1e-9 && r1 < 1e-9) continue
    const nA = jointN[i] ?? segN[i]
    const nB = jointN[i2] ?? segN[i % segs]
    const y0 = profile[i][1], y1 = profile[i2][1]
    for (let k = 0; k < S; k++) {
      const k2 = (k + 1) % S
      const p0 = pos[i][k], p1 = pos[i][k2], p2 = pos[i2][k2], p3 = pos[i2][k]
      const q0 = nrmAt(i, k, nA), q1 = nrmAt(i, k2, nA), q2 = nrmAt(i2, k2, nB), q3 = nrmAt(i2, k, nB)
      const sm = smooth ? 1 : 0
      if (r0 >= 1e-9) addTri(m, p0, p1, p2, q0, q1, q2, uvAt(r0, y0, k), uvAt(r0, y0, k2), uvAt(r1, y1, k2), mat, sm)
      if (r1 >= 1e-9) addTri(m, p0, p2, p3, q0, q2, q3, uvAt(r0, y0, k), uvAt(r1, y1, k2), uvAt(r1, y1, k), mat, sm)
    }
  }
  const capAt = (i: number, dir: number): void => {
    const [r, y] = profile[i]
    if (r < 1e-9) return
    const nn: Vec3 = [0, dir, 0]
    for (let k = 0; k < S; k++) {
      const k2 = (k + 1) % S
      addTri(m, [0, y, 0], pos[i][k], pos[i][k2], nn, nn, nn, [0, y], uvAt(r, y, k), uvAt(r, y, k2), mat, 0)
    }
  }
  if (!closed) {
    capAt(0, -1)
    capAt(P - 1, 1)
  }
  return m
}

export function cylinder(radius: number, height: number, radiusTop: number, rim: number, segments: number, mat: string): Mesh {
  const r0 = radius
  const r1 = radiusTop
  const h = height / 2
  if (rim <= 1e-6) {
    return revolve([[0, -h], [r0, -h], [r1, h], [0, h]], segments, mat)
  }
  const rr = Math.min(rim, Math.min(r0, r1) * 0.99, h * 0.99)
  const prof: [number, number][] = []
  prof.push([0, -h])
  prof.push([r0 - rr, -h])
  const arcSeg = 4
  for (let i = 1; i <= arcSeg; i++) {
    const a = -Math.PI / 2 + (i / arcSeg) * (Math.PI / 2)
    prof.push([r0 - rr + Math.cos(a) * rr, -h + rr + Math.sin(a) * rr])
  }
  for (let i = 1; i <= arcSeg; i++) {
    const a = (i / arcSeg) * (Math.PI / 2)
    prof.push([r1 - rr + Math.cos(a) * rr, h - rr + Math.sin(a) * rr])
  }
  prof.push([0, h])
  return revolve(prof, segments, mat)
}

/** 放样：把若干「矩形截面（可圆角）」按 y 桥接。 */
export function loft(sections: { y: number; size: [number, number]; radius?: number }[], segments: number, mat: string): Mesh {
  if (sections.length < 2) return meshNew()
  const ordered = sections.slice().sort((a, b) => a.y - b.y)
  const rings = ordered.map((s) => outlinePoints({ kind: (s.radius ?? 0) > 0 ? 'roundedRect' : 'rect', size: s.size, radius: s.radius }))
  const m = meshNew()
  const S = Math.max(3, Math.round(segments))
  for (let i = 0; i < rings.length - 1; i++) {
    const A = rings[i]
    const Bp = rings[i + 1]
    void S
    const n = A.length
    for (let j = 0; j < n; j++) {
      const k = (j + 1) % n
      const y0 = ordered[i].y, y1 = ordered[i + 1].y
      addQuad(m, {
        p: [[A[j][0], y0, A[j][1]], [A[k][0], y0, A[k][1]], [Bp[k][0], y1, Bp[k][1]], [Bp[j][0], y1, Bp[j][1]]],
        uv: [[A[j][0], y0], [A[k][0], y0], [Bp[k][0], y1], [Bp[j][0], y1]]
      }, mat, 0)
    }
  }
  const capRing = (ring: Ring, y: number, dir: number): void => {
    const nn: Vec3 = [0, dir, 0]
    const c: Vec3 = [0, y, 0]
    for (let j = 0; j < ring.length; j++) {
      const k = (j + 1) % ring.length
      addTri(m, c, [ring[j][0], y, ring[j][1]], [ring[k][0], y, ring[k][1]], nn, nn, nn,
        [0, 0], [ring[j][0], ring[j][1]], [ring[k][0], ring[k][1]], mat, 0)
    }
  }
  capRing(rings[0], ordered[0].y, -1)
  capRing(rings[rings.length - 1], ordered[ordered.length - 1].y, 1)
  return m
}

/** 挤出：二维轮廓沿 Z 挤出；rim 为端面倒角（靠重生成更小的轮廓实现，只对语义轮廓精确）。 */
export function extrude(o: OutlineDoc, depth: number, rim: number, segments: number, mat: string): Mesh {
  void segments
  const m = meshNew()
  const hz = depth / 2
  const rr = Math.min(rim, hz * 0.98, Math.min(o.size?.[0] ?? 1, o.size?.[1] ?? 1) * 0.49)
  const layers: { z: number; inset: number }[] = []
  if (rr > 1e-6) {
    layers.push({ z: -hz, inset: rr }, { z: -hz + rr, inset: 0 }, { z: hz - rr, inset: 0 }, { z: hz, inset: rr })
  } else {
    layers.push({ z: -hz, inset: 0 }, { z: hz, inset: 0 })
  }
  const rings = layers.map((l) => outlinePoints(o, l.inset))
  for (let i = 0; i < rings.length - 1; i++) {
    const A = rings[i], Bp = rings[i + 1]
    const n = A.length
    for (let j = 0; j < n; j++) {
      const k = (j + 1) % n
      addQuad(m, {
        p: [[A[j][0], A[j][1], layers[i].z], [A[k][0], A[k][1], layers[i].z], [Bp[k][0], Bp[k][1], layers[i + 1].z], [Bp[j][0], Bp[j][1], layers[i + 1].z]],
        uv: [[A[j][0], A[j][1]], [A[k][0], A[k][1]], [Bp[k][0], Bp[k][1]], [Bp[j][0], Bp[j][1]]]
      }, mat, 0)
    }
  }
  const capRing = (ring: Ring, z: number, dir: number): void => {
    const nn: Vec3 = [0, 0, dir]
    let cx = 0, cy = 0
    for (const p of ring) { cx += p[0]; cy += p[1] }
    cx /= ring.length; cy /= ring.length
    for (let j = 0; j < ring.length; j++) {
      const k = (j + 1) % ring.length
      addTri(m, [cx, cy, z], [ring[j][0], ring[j][1], z], [ring[k][0], ring[k][1], z], nn, nn, nn,
        [cx, cy], [ring[j][0], ring[j][1]], [ring[k][0], ring[k][1]], mat, 1)
    }
  }
  capRing(rings[0], layers[0].z, -1)
  capRing(rings[rings.length - 1], layers[layers.length - 1].z, 1)
  return m
}

export function torus(radius: number, tube: number, segments: number, tubeSegments: number, mat: string): Mesh {
  const prof: [number, number][] = []
  const ts = Math.max(3, tubeSegments)
  for (let i = 0; i <= ts; i++) {
    const a = (i / ts) * Math.PI * 2
    prof.push([radius + Math.cos(a) * tube, Math.sin(a) * tube])
  }
  // 旋转体的剖面是开环（首尾重合），会重复补盖，这里改成从轴线外侧起始的闭环：
  const m = revolve(prof, segments, mat, true, true)
  return m
}

export function buildShape(shape: ShapeDoc, mat: string): Mesh {
  switch (shape.kind) {
    case 'box':
      return roundedBox(shape.size, shape.radius ?? 0, shape.segments ?? 6, mat)
    case 'cylinder':
      return cylinder(shape.radius, shape.height, shape.radiusTop ?? shape.radius, shape.rim ?? 0, shape.segments ?? 32, mat)
    case 'revolve':
      return revolve(shape.profile, shape.segments ?? 32, mat)
    case 'loft':
      return loft(shape.sections, shape.segments ?? 24, mat)
    case 'extrude':
      return extrude(shape.outline, shape.depth, shape.rim ?? 0, shape.segments ?? 24, mat)
    case 'torus':
      return torus(shape.radius, shape.tube, shape.segments ?? 32, shape.tubeSegments ?? 12, mat)
    default: {
      const never: never = shape
      throw new Error('E_SHAPE_KIND: ' + String((never as { kind?: string })?.kind))
    }
  }
}

// ---------------------------------------------------------------- 布尔（凸切割体）

interface Poly { p: Vec3[]; n: Vec3[]; uv: [number, number][] }

function planeOf(m: Mesh, ti: number): { n: Vec3; d: number } {
  const a = m.tri[ti * 3] * 3, b = m.tri[ti * 3 + 1] * 3, c = m.tri[ti * 3 + 2] * 3
  const e1 = [m.p[b] - m.p[a], m.p[b + 1] - m.p[a + 1], m.p[b + 2] - m.p[a + 2]]
  const e2 = [m.p[c] - m.p[a], m.p[c + 1] - m.p[a + 1], m.p[c + 2] - m.p[a + 2]]
  const g: Vec3 = [e1[1] * e2[2] - e1[2] * e2[1], e1[2] * e2[0] - e1[0] * e2[2], e1[0] * e2[1] - e1[1] * e2[0]]
  const l = Math.hypot(g[0], g[1], g[2]) || 1
  const n: Vec3 = [g[0] / l, g[1] / l, g[2] / l]
  return { n, d: n[0] * m.p[a] + n[1] * m.p[a + 1] + n[2] * m.p[a + 2] }
}

export function planesOf(m: Mesh, eps = 1e-3): { n: Vec3; d: number }[] {
  const out: { n: Vec3; d: number }[] = []
  const q = (v: number): number => Math.round(v / eps)
  const seen = new Set<string>()
  for (let ti = 0; ti < m.tri.length / 3; ti++) {
    const pl = planeOf(m, ti)
    const k = q(pl.n[0]) + ',' + q(pl.n[1]) + ',' + q(pl.n[2]) + '|' + q(pl.d)
    if (seen.has(k)) continue
    seen.add(k)
    out.push(pl)
  }
  return out
}

function polyFromTri(m: Mesh, ti: number): Poly {
  const a = m.tri[ti * 3], b = m.tri[ti * 3 + 1], c = m.tri[ti * 3 + 2]
  return {
    p: [[m.p[a * 3], m.p[a * 3 + 1], m.p[a * 3 + 2]], [m.p[b * 3], m.p[b * 3 + 1], m.p[b * 3 + 2]], [m.p[c * 3], m.p[c * 3 + 1], m.p[c * 3 + 2]]],
    n: [[m.n[a * 3], m.n[a * 3 + 1], m.n[a * 3 + 2]], [m.n[b * 3], m.n[b * 3 + 1], m.n[b * 3 + 2]], [m.n[c * 3], m.n[c * 3 + 1], m.n[c * 3 + 2]]],
    uv: [[m.uv[a * 2], m.uv[a * 2 + 1]], [m.uv[b * 2], m.uv[b * 2 + 1]], [m.uv[c * 2], m.uv[c * 2 + 1]]]
  }
}

/**
 * 用一个平面切多边形。约定「正侧」= 法线指向的一侧（凸体的面法线朝外，所以正侧是体外）。
 * 返回 pos / neg，不用 inside/outside：这对词在「切割体」与「主体」两处含义相反，是上版出错的根源。
 */
function splitPoly(poly: Poly, n: Vec3, d: number): { pos: Poly | null; neg: Poly | null } {
  const dist = poly.p.map((p) => n[0] * p[0] + n[1] * p[1] + n[2] * p[2] - d)
  if (dist.every((v) => v >= -1e-9)) return { pos: poly, neg: null }
  if (dist.every((v) => v <= 1e-9)) return { pos: null, neg: poly }
  const ins: Poly = { p: [], n: [], uv: [] }
  const outs: Poly = { p: [], n: [], uv: [] }
  const cnt = poly.p.length
  for (let i = 0; i < cnt; i++) {
    const j = (i + 1) % cnt
    const di = dist[i], dj = dist[j]
    const pi = poly.p[i], pj = poly.p[j]
    if (di >= -1e-9) {
      ins.p.push(pi); ins.n.push(poly.n[i]); ins.uv.push(poly.uv[i])
    }
    if (di <= 1e-9) {
      outs.p.push(pi); outs.n.push(poly.n[i]); outs.uv.push(poly.uv[i])
    }
    if ((di > 1e-9 && dj < -1e-9) || (di < -1e-9 && dj > 1e-9)) {
      const t = di / (di - dj)
      const p: Vec3 = [pi[0] + (pj[0] - pi[0]) * t, pi[1] + (pj[1] - pi[1]) * t, pi[2] + (pj[2] - pi[2]) * t]
      const nv: Vec3 = [poly.n[i][0] + (poly.n[j][0] - poly.n[i][0]) * t, poly.n[i][1] + (poly.n[j][1] - poly.n[i][1]) * t, poly.n[i][2] + (poly.n[j][2] - poly.n[i][2]) * t]
      const uv: [number, number] = [poly.uv[i][0] + (poly.uv[j][0] - poly.uv[i][0]) * t, poly.uv[i][1] + (poly.uv[j][1] - poly.uv[i][1]) * t]
      ins.p.push(p); ins.n.push(nv); ins.uv.push(uv)
      outs.p.push(p); outs.n.push(nv); outs.uv.push(uv)
    }
  }
  return { pos: ins.p.length >= 3 ? ins : null, neg: outs.p.length >= 3 ? outs : null }
}

function emitPoly(m: Mesh, poly: Poly, mat: string, smooth: number): void {
  const base = poly.p[0]
  const sum: Vec3 = [0, 0, 0]
  for (const n of poly.n) { sum[0] += n[0]; sum[1] += n[1]; sum[2] += n[2] }
  void base
  for (let i = 1; i < poly.p.length - 1; i++) {
    addTri(m, poly.p[0], poly.p[i], poly.p[i + 1], poly.n[0], poly.n[i], poly.n[i + 1], poly.uv[0], poly.uv[i], poly.uv[i + 1], mat, smooth)
  }
}

export function isConvex(m: Mesh): boolean {
  const pls = planesOf(m)
  for (const ti of Array.from({ length: m.tri.length / 3 }, (_, i) => i)) {
    const pl = planeOf(m, ti)
    for (const q of pls) {
      if (pl.n[0] * q.n[0] + pl.n[1] * q.n[1] + pl.n[2] * q.n[2] > 0.999) continue
      // 与 q 不共面则检查是否越过它的外侧
      const a = m.tri[ti * 3] * 3
      const sd = q.n[0] * m.p[a] + q.n[1] * m.p[a + 1] + q.n[2] * m.p[a + 2] - q.d
      if (sd > 1e-6) return false
    }
  }
  return true
}

/**
 * 主体减去凸切割体。
 * 逐平面「外侧定型、内侧继续切」：三角形减去凸体后不需要带洞三角化，
 * 碎片在切的过程中就已定型。切割体自身的面若主体是凸的，会作为新封口补上；
 * 主体非凸时只切不封口，并记一条降级。
 */
export function subtractConvex(subject: Mesh, cutter: Mesh, mat: string): { mesh: Mesh; degraded: string | null } {
  const cPlanes = planesOf(cutter)
  const out = meshNew()
  for (let ti = 0; ti < subject.tri.length / 3; ti++) {
    let active: Poly[] = [polyFromTri(subject, ti)]
    const finals: Poly[] = []
    for (const pl of cPlanes) {
      const next: Poly[] = []
      for (const poly of active) {
        const { pos, neg } = splitPoly(poly, pl.n, pl.d)
        // 正侧 = 切割体外，可以定型；负侧继续被后面的平面切
        if (pos) finals.push(pos)
        if (neg) next.push(neg)
      }
      active = next
      if (active.length === 0) break
    }
    // active 是「所有平面负侧」= 落在切割体内，丢弃
    for (const f of finals) emitPoly(out, f, subject.mat[ti], subject.smooth[ti])
  }
  let degraded: string | null = null
  if (isConvex(subject)) {
    const sPlanes = planesOf(subject)
    for (let ti = 0; ti < cutter.tri.length / 3; ti++) {
      let active: Poly[] = [polyFromTri(cutter, ti)]
      for (const pl of sPlanes) {
        // 主体平面法线朝外，负侧才是主体内部；切割体表面只保留这段
        const next: Poly[] = []
        for (const poly of active) {
          const { pos, neg } = splitPoly(poly, pl.n, pl.d)
          if (neg) next.push(neg)
          void pos
        }
        active = next
        if (active.length === 0) break
      }
      for (const p of active) {
        const rev: Poly = { p: p.p.slice().reverse(), n: p.n.map((n) => [-n[0], -n[1], -n[2]] as Vec3).reverse(), uv: p.uv.slice().reverse() }
        emitPoly(out, rev, mat, 0)
      }
    }
  } else {
    degraded = '主体不是凸体：只切不封口（内壁不可见）'
    // 补一份切割体在主体包围盒内的面，避免完全漏光
    const b: Bounds = bounds(subject)
    for (let ti = 0; ti < cutter.tri.length / 3; ti++) {
      const poly = polyFromTri(cutter, ti)
      const inside = poly.p.every((p) => p[0] >= b.min[0] - 1e-6 && p[0] <= b.max[0] + 1e-6 && p[1] >= b.min[1] - 1e-6 && p[1] <= b.max[1] + 1e-6 && p[2] >= b.min[2] - 1e-6 && p[2] <= b.max[2] + 1e-6)
      if (!inside) continue
      const rev: Poly = { p: poly.p.slice().reverse(), n: poly.n.map((n) => [-n[0], -n[1], -n[2]] as Vec3).reverse(), uv: poly.uv.slice().reverse() }
      emitPoly(out, rev, mat, 0)
    }
  }
  return { mesh: stitchTJunctions(out), degraded }
}

function mirrorMesh(m: Mesh, axis: 'x' | 'z', gap: number): Mesh {
  const c = cloneMesh(m)
  const k = axis === 'x' ? 0 : 2
  // 以 x = gap/2（或 z = gap/2）为镜面：p' = gap - p
  for (let i = 0; i < c.p.length; i += 3) c.p[i + k] = gap - c.p[i + k]
  for (let i = 0; i < c.n.length; i += 3) c.n[i + k] = -c.n[i + k]
  for (let i = 0; i < c.tri.length; i += 3) {
    const b = c.tri[i + 1]
    c.tri[i + 1] = c.tri[i + 2]
    c.tri[i + 2] = b
  }
  return c
}

export function applyMods(shape: ShapeDoc, mods: ModDoc[] | undefined, mat: string): BuildResult {
  const warnings: string[] = []
  let current: ShapeDoc = { ...shape }
  let mesh: Mesh | null = null
  const stack = mods ?? []
  for (const mod of stack) {
    if (mod.kind === 'bevel') {
      if (mesh) {
        warnings.push('bevel 必须排在阵列/镜像/布尔之前（它通过重生成圆角实现），本条被忽略')
        continue
      }
      if (current.kind === 'box') {
        current = { ...current, radius: mod.radius, segments: mod.segments ?? current.segments ?? 6 }
      } else if (current.kind === 'cylinder') {
        current = { ...current, rim: mod.radius }
      } else if (current.kind === 'extrude') {
        current = { ...current, rim: mod.radius }
      } else {
        warnings.push('bevel 只支持 box / cylinder / extrude（棱柱），对 ' + current.kind + ' 无效')
      }
      continue
    }
    if (!mesh) mesh = buildShape(current, mat)
    if (mod.kind === 'array') {
      const base = mesh
      const k = mod.axis === 'x' ? 0 : mod.axis === 'y' ? 1 : 2
      const out = cloneMesh(base)
      for (let i = 1; i < mod.count; i++) {
        const c = cloneMesh(base)
        for (let v = 0; v < c.p.length; v += 3) c.p[v + k] += mod.pitch * i
        mergeMesh(out, c)
      }
      mesh = out
    } else if (mod.kind === 'mirror') {
      mergeMesh(mesh, mirrorMesh(mesh, mod.axis, mod.gap ?? 0))
    } else if (mod.kind === 'subtract') {
      const cut = buildShape(mod.cut, mat)
      const r = subtractConvex(mesh, cut, mat)
      if (r.degraded) warnings.push('subtract: ' + r.degraded)
      mesh = r.mesh
    }
  }
  if (!mesh) mesh = buildShape(current, mat)
  return { mesh, warnings }
}

export type { Bounds }
