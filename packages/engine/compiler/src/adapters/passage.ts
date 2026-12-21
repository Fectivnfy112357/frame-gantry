import type { ViewCue } from '../shot-effects.ts'
export type XY = [number, number]
export type Boundary = { outer: XY[]; islands: XY[][] }
const fail = (why: string): never => {
  throw Error('E_SHOT_PASSAGE: ' + why)
}
const edges = (p: XY[]) => p.map((v, i) => [v, p[(i + 1) % p.length]!] as const)
const orient = (a: XY, b: XY, p: XY) => (b[0] - a[0]) * (p[1] - a[1]) - (b[1] - a[1]) * (p[0] - a[0])
export function inside(p: XY, ring: XY[]) {
  let odd = false
  for (const [a, b] of edges(ring))
    if (b[1] > p[1] !== a[1] > p[1] && p[0] < a[0] + ((p[1] - a[1]) * (b[0] - a[0])) / (b[1] - a[1])) odd = !odd
  return odd
}
function distance(p: XY, a: XY, b: XY) {
  const x = b[0] - a[0],
    y = b[1] - a[1]
  const t = Math.max(0, Math.min(1, ((p[0] - a[0]) * x + (p[1] - a[1]) * y) / (x * x + y * y) || 0))
  return Math.hypot(p[0] - a[0] - t * x, p[1] - a[1] - t * y)
}
function gap(a: XY, b: XY, c: XY, d: XY) {
  if (orient(a, b, c) * orient(a, b, d) < 0 && orient(c, d, a) * orient(c, d, b) < 0) return 0
  return Math.min(distance(a, c, d), distance(b, c, d), distance(c, a, b), distance(d, a, b))
}
export function boundaryOf(input: Boundary) {
  if (!input || !Array.isArray(input.islands)) fail('missing rings')
  const rings = [input.outer, ...input.islands].map((r) => {
    if (!Array.isArray(r) || r.length < 3) fail('invalid ring')
    const points = r.map((p) => {
      if (!Array.isArray(p) || p.length !== 2 || !p.every((x) => Number.isFinite(x) && Number.isFinite(Math.fround(x))))
        fail('invalid point')
      return p.map(Math.fround) as XY
    })
    const lines = edges(points)
    for (const [i, [a, b]] of lines.entries()) {
      if (!orient(a, b, points[(i + 2) % points.length]!)) fail('degenerate ring')
      for (const [j, [c, d]] of lines.entries())
        if (j > i + 1 && !(i === 0 && j === lines.length - 1) && !gap(a, b, c, d)) fail('self crossing ring')
    }
    return points
  })
  for (const [i, r] of rings.entries())
    if (i > 0) {
      if (!inside(r[0]!, rings[0]!)) fail('island outside')
      for (const [j, s] of rings.entries())
        if (j !== i) {
          if (j > 0 && inside(r[0]!, s)) fail('nested islands')
          if (edges(r).some(([a, b]) => edges(s).some(([c, d]) => !gap(a, b, c, d)))) fail('touching rings')
        }
    }
  return rings
}

/** 只有内核可检查的实体绘制，才可以将局部三角形作为投影与净空的依据。 */
export function solidSurface(T: any, mesh: any) {
  const m = mesh.material
  const callbacks = T.Object3D.prototype
  const material = T.Material.prototype
  return !!(
    mesh.constructor === T.Mesh &&
    mesh.onBeforeRender === callbacks.onBeforeRender &&
    mesh.onAfterRender === callbacks.onAfterRender &&
    !mesh.geometry?.morphAttributes?.position?.length &&
    !mesh.geometry?.isInstancedBufferGeometry &&
    m &&
    [T.MeshBasicMaterial, T.MeshStandardMaterial, T.MeshLambertMaterial, T.MeshPhongMaterial].includes(m.constructor) &&
    m.onBeforeCompile === material.onBeforeCompile &&
    m.onBeforeRender === material.onBeforeRender &&
    m.customProgramCacheKey === material.customProgramCacheKey &&
    m.visible &&
    !m.transparent &&
    m.opacity === 1 &&
    !m.alphaTest &&
    !m.alphaHash &&
    !m.wireframe &&
    m.depthWrite &&
    m.colorWrite &&
    m.depthTest &&
    m.depthFunc === T.LessEqualDepth &&
    m.blending === T.NormalBlending &&
    !m.displacementMap &&
    !m.polygonOffset &&
    !m.stencilWrite &&
    !m.clippingPlanes?.length
  )
}
/** 正绕向三角形的内部边必须完全抵消。剩余有向边等于外墙矩形减孔再加岛，故绕数同时约束漏面和重叠。 */
export function verifyOpening(T: any, mesh: any, rings: XY[][], scene: any, camera: any) {
  let root = mesh
  while (root?.parent) {
    if (!root.visible || root.isLOD) fail('hidden or conditional wall')
    root = root.parent
  }
  const g = mesh?.geometry,
    p = g?.attributes?.position,
    ix = g?.index
  const count = ix?.count ?? p?.count
  if (
    root !== scene ||
    !scene.visible ||
    scene.overrideMaterial ||
    scene.onBeforeRender !== T.Object3D.prototype.onBeforeRender ||
    scene.onAfterRender !== T.Object3D.prototype.onAfterRender ||
    !mesh.layers.test(camera.layers) ||
    !solidSurface(T, mesh) ||
    mesh.material.side !== T.DoubleSide ||
    !p ||
    !(p.array instanceof Float32Array) ||
    p.count * 3 !== p.array.length ||
    (ix &&
      (!(ix.array instanceof Uint16Array || ix.array instanceof Uint32Array) ||
        ix.itemSize !== 1 ||
        ix.normalized ||
        ix.count !== ix.array.length)) ||
    p.itemSize !== 3 ||
    p.normalized ||
    !count ||
    count % 3 ||
    g.drawRange.start !== 0 ||
    !(g.drawRange.count >= count)
  )
    fail('expected a solid static planar wall')
  mesh.updateWorldMatrix(true, false)
  const m = mesh.matrixWorld.elements
  for (let i = 0; i < 3; i++)
    for (let j = i; j < 3; j++) {
      const dot = m[4 * i] * m[4 * j] + m[4 * i + 1] * m[4 * j + 1] + m[4 * i + 2] * m[4 * j + 2]
      if (!Number.isFinite(dot) || Math.abs(dot - Number(i === j)) > 64 * Number.EPSILON) fail('non-rigid wall')
    }
  if (!(mesh.matrixWorld.determinant() > 0) || !m.every(Number.isFinite) || m[3] || m[7] || m[11] || m[15] !== 1)
    fail('reflected or non-affine wall')
  const remaining = new Map<string, number>()
  function add(a: XY, b: XY) {
    const ab = JSON.stringify([a, b]),
      ba = JSON.stringify([b, a])
    if (remaining.has(ba)) {
      const n = remaining.get(ba)! - 1
      if (n) remaining.set(ba, n)
      else remaining.delete(ba)
    } else remaining.set(ab, (remaining.get(ab) ?? 0) + 1)
  }
  let left = Infinity,
    right = -Infinity,
    bottom = Infinity,
    top = -Infinity
  function vertex(i: number): XY {
    const k = ix ? ix.array[i] : i,
      x = p.array[3 * k],
      y = p.array[3 * k + 1]
    if (p.array[3 * k + 2] !== 0 || !Number.isFinite(x) || !Number.isFinite(y)) fail('non-planar wall')
    left = Math.min(left, x)
    right = Math.max(right, x)
    top = Math.max(top, y)
    bottom = Math.min(bottom, y)
    return [x, y]
  }
  for (let i = 0; i < count; i += 3) {
    const a = vertex(i),
      b = vertex(i + 1),
      c = vertex(i + 2)
    if (!(orient(a, b, c) > 0)) fail('wall winding')
    add(a, b)
    add(b, c)
    add(c, a)
  }
  if (rings[0]!.some(([x, y]) => x <= left || x >= right || y <= bottom || y >= top)) fail('unbounded opening')
  const frame: XY[] = [
    [left, bottom],
    [right, bottom],
    [right, top],
    [left, top]
  ]
  for (const [i, r] of [frame, ...rings].entries()) {
    const segments = edges(r)
    const ccw = segments.reduce((sum, [a, b]) => sum + a[0] * b[1] - a[1] * b[0], 0) > 0
    for (const [a, b] of segments)
      if (ccw === (i === 1)) add(a, b)
      else add(b, a)
  }
  if (remaining.size) fail('declared boundary does not match wall triangles')
  return [...m]
}
function hull(points: XY[]) {
  const unique = Array.from(new Map(points.map((p) => [String(p), p])).values()).sort(
    (a, b) => a[0] - b[0] || a[1] - b[1]
  )
  if (unique.length < 3) return unique
  function chain(p: XY[]) {
    const out: XY[] = []
    for (const q of p) {
      while (out.length > 1 && orient(out.at(-2)!, out.at(-1)!, q) <= 0) out.pop()
      out.push(q)
    }
    out.pop()
    return out
  }
  return [...chain(unique), ...chain(unique.reverse())]
}
function clear(section: XY[], rings: XY[][], margin: number) {
  if (!section.length) return true
  if (section.some((p) => !inside(p, rings[0]!) || rings.slice(1).some((r) => inside(p, r)))) return false
  if (rings.slice(1).some((r) => inside(r[0]!, section))) return false
  for (const r of rings)
    for (const [a, b] of edges(r)) for (const [c, d] of edges(section)) if (!(gap(a, b, c, d) > margin)) return false
  return true
}

/** 对每条直线段的两端保护体求扫掠凸包截面。变向或变焦时以整个区间的最大角点半径包围，不足时拒绝。 */
export function preparePassage(T: any, cue: ViewCue, aim: any, mesh: any, rings: XY[][], camera: any) {
  const { move, lens } = cue
  if (move.kind !== 'pass' || lens.kind !== 'fov') return fail('expected a path and explicit lens')
  const inverse = mesh.matrixWorld.clone().invert()
  const world = move.path.map((p) => new T.Vector3(...p))
  const local = world.map((p) => p.clone().applyMatrix4(inverse))
  const sign = move.direction === 'frontToBack' ? 1 : -1
  const lengths = [0]
  let crossings = 0,
    tangent: any,
    used = 0
  const fixed = [lens.verticalDeg, ...(cue.shift ?? []), ...(cue.rollDeg ? [cue.rollDeg] : [])].every((tr) =>
    tr.every((k) => k.value === tr[0]!.value)
  )
  const extent = Math.max(...lens.verticalDeg.map((k) => Math.tan((k.value * Math.PI) / 360)))
  const maxShift = (axis: number) => Math.max(0, ...(cue.shift?.[axis]?.map((k) => Math.abs(k.value)) ?? []))
  const near = camera.near,
    aspect = camera.aspect
  const radius = near * Math.hypot(1, extent * aspect * (1 + 2 * maxShift(0)), extent * (1 + 2 * maxShift(1)))
  if (!(local[0].z * sign > 0 && local.at(-1).z * sign < 0 && near > 0 && Number.isFinite(radius)))
    fail('wrong traversal direction')
  for (let i = 1; i < world.length; i++) {
    const a = world[i - 1],
      b = world[i],
      delta = b.clone().sub(a),
      length = delta.length()
    if (!(length > 0 && Number.isFinite(length))) fail('invalid path')
    lengths.push(lengths.at(-1)! + length)
    const u = delta.normalize(),
      from = local[i - 1],
      to = local[i]
    if (!from.z || !to.z) fail('tangency or ambiguous crossing')
    if (from.z * to.z < 0) crossings++
    if (move.gaze === 'tangent') {
      if (
        (tangent && tangent.distanceTo(u) > 64 * Number.EPSILON) ||
        (!tangent && u.distanceTo(aim.clone().sub(a).normalize()) > 64 * Number.EPSILON)
      )
        fail('discontinuous tangent or mismatched initial aim')
      tangent = u
    } else {
      const t = Math.max(0, Math.min(1, aim.clone().sub(a).dot(u) / length))
      if (aim.distanceTo(a.clone().lerp(b, t)) <= 64 * Number.EPSILON * length) fail('path crosses aim')
    }
    if (++used > move.subdivisionBudget) fail('clearance budget exhausted')
    if (Math.min(from.z, to.z) > radius || Math.max(from.z, to.z) < -radius) continue
    const eps = 128 * Number.EPSILON * Math.max(1, length, radius, from.length(), to.length(), a.length(), b.length())
    if (!fixed || !tangent) {
      // 保守接受条件只覆盖一个胶囊。球心到门面的深度大于半径时不产生截面。
      const dz = to.z - from.z
      const ts = [(-radius - from.z) / dz, (radius - from.z) / dz].sort((l, r) => l - r)
      const xy = (t: number): XY => [from.x + (to.x - from.x) * t, from.y + (to.y - from.y) * t]
      if (
        !clear(
          [xy(dz ? Math.max(0, ts[0]!) : 0), xy(dz ? Math.min(1, ts[1]!) : 1)],
          rings,
          move.clearance + radius + eps
        )
      )
        fail('variable projection clearance unproven')
      continue
    }
    const right = tangent
      .clone()
      .cross(new T.Vector3(0, 1, 0))
      .normalize()
      .applyAxisAngle(tangent, (-(cue.rollDeg?.[0]?.value ?? 0) * Math.PI) / 180)
    if (!right.lengthSq()) fail('singular basis')
    const up = right.clone().cross(tangent)
    const sx = cue.shift?.[0][0]?.value ?? 0,
      sy = cue.shift?.[1][0]?.value ?? 0
    const corners = [a, b]
      .flatMap((eye) => [
        eye.clone(),
        ...[-1, 1].flatMap((x) =>
          [-1, 1].map((y) =>
            eye
              .clone()
              .addScaledVector(tangent, near)
              .addScaledVector(right, (x - 2 * sx) * near * extent * aspect)
              .addScaledVector(up, (y + 2 * sy) * near * extent)
          )
        )
      ])
      .map((p) => p.applyMatrix4(inverse))
    const points: XY[] = []
    for (const p of corners) {
      if (Math.abs(p.z) <= eps) points.push([p.x, p.y])
      for (const q of corners)
        if (p.z * q.z < 0) {
          const c = p.clone().lerp(q, p.z / (p.z - q.z))
          points.push([c.x, c.y])
        }
    }
    if (!clear(hull(points), rings, move.clearance + eps)) fail('wall or island intersects swept near plane')
  }
  if (crossings !== 1) fail('expected exactly one crossing')
  return (progress: number) => {
    const s = progress * lengths.at(-1)!
    const i = lengths.findIndex((v, i) => i > 0 && v >= s)
    const position = world[i - 1].clone().lerp(world[i], (s - lengths[i - 1]!) / (lengths[i]! - lengths[i - 1]!))
    return { position, target: tangent ? position.clone().add(tangent) : aim.clone() }
  }
}
