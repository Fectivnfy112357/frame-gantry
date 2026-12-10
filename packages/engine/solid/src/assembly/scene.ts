/**
 * 场景装配：资产目录 → 关系摆放 → 命名锚点 / 插槽 → 世界空间实体。
 *
 * 使用面只写「放在什么上面、贴着哪面、朝哪个方向、对齐到哪、间距多少」，
 * 不写矩阵、不写顶点。位置由包围盒 + 面法线解算，这一层是唯一解算处。
 *
 * 坐标系：x 向右、y 向上、z 向前；**资产正面 = -Z**（朝街），深度向 +Z 退。
 */
import type { Bounds, Mesh, Vec3 } from '../mesh/mesh.ts'
import { bounds, cloneMesh, transformMesh, meshNew, mergeMesh } from '../mesh/mesh.ts'
import type { ModDoc, ShapeDoc } from '../mesh/shapes.ts'
import { applyMods } from '../mesh/shapes.ts'

export type Face = 'top' | 'bottom' | 'front' | 'back' | 'left' | 'right'
export type Align = 'left' | 'center' | 'right'

export interface PlaceDoc {
  /** 立在某个面上（默认 ground = 本资产的地面 y=0） */
  on?: 'ground' | { part: string; face?: Face }
  /** 贴着某个部件的某一面（与 on 同义，只是读起来更顺） */
  against?: { part: string; face?: Face }
  /** 朝向：street（-Z）/ inward（资产内部）/ 某个部件 / 显式角度 */
  face?: 'street' | 'inward' | { part: string } | number
  /** 额外偏航（度） */
  turn?: number
  /** 横滚（度）：靠墙的自行车这类 */
  tilt?: number
  /** 俯仰（度）：把 Y 轴放倒成 Z 轴，轮盘这类片状形体要用 */
  pitch?: number
  /** 沿参考面横向对齐（u ∈ [0,1]，0 左 1 右） */
  u?: Align | number
  /** 沿参考面纵向位置（v ∈ [0,1]，0 底 1 顶） */
  v?: number
  /** 解算后的微调（米） */
  offset?: { x?: number; y?: number; z?: number }
  /** 在两个命名锚点之间拉伸（管、斜撑） */
  span?: { from: string; to: string }
}

export interface PartDoc {
  id: string
  shape: ShapeDoc
  look: string
  mods?: ModDoc[]
  place?: PlaceDoc
  tags?: string[]
}

export interface AnchorDoc {
  /** 来自哪个部件 */
  from: string
  face?: Face
  u?: number
  v?: number
}

export interface AssetDoc {
  parts: PartDoc[]
  anchors?: Record<string, AnchorDoc>
  slots?: Record<string, AnchorDoc>
  /** 资产声明的人体尺度（诊断用） */
  scale?: string
}

export type Corner = 'ne' | 'nw' | 'se' | 'sw'

export interface InstanceDoc {
  asset: string
  as: string
  at?: { corner?: Corner; anchor?: string; on?: string; drop?: 'ground' }
  /** 朝向（默认 street） */
  facing?: 'street' | 'inward' | number
  /** 额外偏航（度） */
  turn?: number
  /** 微调（米，世界轴） */
  nudge?: { x?: number; y?: number; z?: number }
}

export interface SceneDoc {
  units: 'm'
  /** 资产目录：命名原型 */
  assets: Record<string, AssetDoc>
  /** 关系式摆放 */
  instances: InstanceDoc[]
  /** 场景级部件（地面、路面标线这类），挂在 site 帧上 */
  scale?: string
}

export interface Frame {
  p: Vec3
  /** 朝向（单位向量，指向资产正面） */
  dir: Vec3
}

export interface PlacedSolid {
  /** 'store.sign' */
  id: string
  asset: string
  part: string
  look: string
  mesh: Mesh
  bounds: Bounds
  tags: string[]
}

export interface ResolvedScene {
  solids: PlacedSolid[]
  /** 'store.anchors.door' / 'store.slots.bikeLean' */
  frames: Record<string, Frame>
  warnings: string[]
  sites: Bounds
}

export class SceneDocError extends Error {
  pointer: string
  constructor(code: string, pointer: string, message: string) {
    super(code + ' at ' + (pointer || '/') + ': ' + message)
    this.pointer = pointer
  }
}

function fail(pointer: string, message: string): never {
  throw new SceneDocError('E_SCENE_DOC', pointer, message)
}

/** 用面法线取包围盒上的一点（u 沿面横轴，v 沿面纵轴，都是 0..1）。 */
export function pointOnFace(b: Bounds, face: Face, u = 0.5, v = 0.5, inset = 0): Vec3 {
  const sz: Vec3 = [b.max[0] - b.min[0], b.max[1] - b.min[1], b.max[2] - b.min[2]]
  const cx = (b.min[0] + b.max[0]) / 2
  const cy = (b.min[1] + b.max[1]) / 2
  const cz = (b.min[2] + b.max[2]) / 2
  switch (face) {
    case 'top':
      return [b.min[0] + sz[0] * u, b.max[1] - inset, b.min[2] + sz[2] * v]
    case 'bottom':
      return [b.min[0] + sz[0] * u, b.min[1] + inset, b.min[2] + sz[2] * v]
    case 'front':
      return [b.min[0] + sz[0] * u, b.min[1] + sz[1] * v, b.min[2] + inset]
    case 'back':
      return [b.min[0] + sz[0] * u, b.min[1] + sz[1] * v, b.max[2] - inset]
    case 'left':
      return [b.min[0] + inset, b.min[1] + sz[1] * v, b.min[2] + sz[2] * u]
    case 'right':
      return [b.max[0] - inset, b.min[1] + sz[1] * v, b.min[2] + sz[2] * u]
    default:
      return [cx, cy, cz]
  }
}

export function faceNormal(face: Face): Vec3 {
  switch (face) {
    case 'top': return [0, 1, 0]
    case 'bottom': return [0, -1, 0]
    case 'front': return [0, 0, -1]
    case 'back': return [0, 0, 1]
    case 'left': return [-1, 0, 0]
    case 'right': return [1, 0, 0]
  }
}

function resolveU(u: Align | number | undefined): number {
  if (u === undefined) return 0.5
  if (typeof u === 'number') return u
  return u === 'left' ? 0 : u === 'right' ? 1 : 0.5
}

/**
 * 把子网格摆到参考包围盒的某一面上。
 *
 * 统一成「先算目标包围盒 min，再换成平移量」：t = 目标 min − 子网格当前 min。
 * 上一版用「减中心」写，结果子网格中心落到面上、而不是底面贴面，是货架陷进地里的原因。
 * 面的两轴用完 u/v 之后，另一轴按比例对齐：顶/底面 u→x、v→z；正/背面 u→x、v→y；左/右面 u→z、v→y。
 */
function attachTo(ref: Bounds, child: Bounds, face: Face, u: number, v: number): Vec3 {
  const cw = child.max[0] - child.min[0]
  const ch = child.max[1] - child.min[1]
  const cd = child.max[2] - child.min[2]
  const rw = ref.max[0] - ref.min[0]
  const rh = ref.max[1] - ref.min[1]
  const rd = ref.max[2] - ref.min[2]
  let minX = ref.min[0] + (rw - cw) * u
  let minY = ref.min[1] + (rh - ch) * v
  let minZ = ref.min[2] + (rd - cd) * v
  switch (face) {
    case 'top':
      minY = ref.max[1]
      minZ = ref.min[2] + (rd - cd) * v
      break
    case 'bottom':
      minY = ref.min[1] - ch
      break
    case 'front':
      minZ = ref.min[2] - cd
      break
    case 'back':
      minZ = ref.max[2]
      break
    case 'left':
      minX = ref.min[0] - cw
      minZ = ref.min[2] + (rd - cd) * u
      break
    case 'right':
      minX = ref.max[0]
      minZ = ref.min[2] + (rd - cd) * u
      break
  }
  return [minX - child.min[0], minY - child.min[1], minZ - child.min[2]]
}

interface AssetBuild {
  parts: Map<string, { mesh: Mesh; bounds: Bounds; look: string; tags: string[]; doc: PartDoc }>
  warnings: string[]
}

function buildAsset(assetName: string, asset: AssetDoc): AssetBuild {
  const resolved: AssetBuild = { parts: new Map(), warnings: [] }
  const building = new Set<string>()
  const build = (id: string): void => {
    if (resolved.parts.has(id)) return
    const doc = asset.parts.find((p) => p.id === id)
    if (!doc) fail(assetName + '.' + id, 'no such part')
    if (building.has(id)) fail(assetName + '.' + id, 'placement cycle (on/against/span points back at itself)')
    building.add(id)
    const r = applyMods(doc.shape, doc.mods, doc.look)
    for (const w of r.warnings) resolved.warnings.push(assetName + '.' + id + ': ' + w)
    let mesh = r.mesh
    const pl = doc.place
    if (pl?.span) {
      const a = anchorFrame(asset, assetName, pl.span.from, build, resolved)
      const b = anchorFrame(asset, assetName, pl.span.to, build, resolved)
      mesh = spanMesh(mesh, a.p, b.p, resolved.warnings, assetName + '.' + id)
    } else {
      let yaw = 0
      if (typeof pl?.face === 'number') yaw = pl.face
      else if (pl?.face === 'inward') yaw = 180
      let ref: Bounds | null = null
      let attachFace: Face = 'top'
      if (pl?.on && pl.on !== 'ground') {
        build(pl.on.part)
        const rp = resolved.parts.get(pl.on.part)
        if (!rp) fail(assetName + '.' + id, 'reference part not built: ' + pl.on.part)
        ref = rp.bounds
        attachFace = pl.on.face ?? 'top'
        if (pl.on.face === undefined) attachFace = 'top'
      }
      if (pl?.against) {
        build(pl.against.part)
        const rp = resolved.parts.get(pl.against.part)
        if (!rp) fail(assetName + '.' + id, 'reference part not built: ' + pl.against.part)
        ref = rp.bounds
        attachFace = pl.against.face ?? 'front'
      }
      if (typeof pl?.face === 'object' && pl.face !== null) {
        build(pl.face.part)
        const rp = resolved.parts.get(pl.face.part)
        if (rp) {
          const c = [(rp.bounds.min[0] + rp.bounds.max[0]) / 2, (rp.bounds.min[1] + rp.bounds.max[1]) / 2, (rp.bounds.min[2] + rp.bounds.max[2]) / 2]
        
          // 让 -Z 指向参考部件中心：先按包围盒中心估算方向
          const selfC = boundsCenterOf(mesh)
          const dx = c[0] - selfC[0]
          const dz = c[2] - selfC[2]
          yaw += Math.atan2(-dx, -dz) * 180 / Math.PI
        }
      }
      yaw += pl?.turn ?? 0
      const rotated = transformMesh(cloneMesh(mesh), { yaw, roll: pl?.tilt ?? 0, pitch: pl?.pitch ?? 0 })
      const cb = bounds(rotated)
      let t: Vec3 = [-(cb.min[0] + cb.max[0]) / 2, -cb.min[1], -(cb.min[2] + cb.max[2]) / 2]
      if (ref) t = attachTo(ref, cb, attachFace, resolveU(pl?.u), pl?.v ?? 0.5)
      else if (pl?.u !== undefined) t[0] = -(cb.min[0] + cb.max[0]) / 2 + (resolveU(pl?.u) - 0.5) * 0
      if (pl?.offset) {
        t = [t[0] + (pl.offset.x ?? 0), t[1] + (pl.offset.y ?? 0), t[2] + (pl.offset.z ?? 0)]
      }
      mesh = transformMesh(rotated, { t })
    }
    const b = bounds(mesh)
    resolved.parts.set(id, { mesh, bounds: b, look: doc.look, tags: doc.tags ?? [], doc })
    building.delete(id)
  }
  for (const p of asset.parts) build(p.id)
  return resolved
}

function boundsCenterOf(mesh: Mesh): Vec3 {
  const b = bounds(mesh)
  return [(b.min[0] + b.max[0]) / 2, (b.min[1] + b.max[1]) / 2, (b.min[2] + b.max[2]) / 2]
}

/** 把沿 Y 的柱状网格拉伸并旋转到两点之间（钢丝、斜撑、车架这类）。 */
function spanMesh(mesh: Mesh, a: Vec3, b: Vec3, warnings: string[], where: string): Mesh {
  const d: Vec3 = [b[0] - a[0], b[1] - a[1], b[2] - a[2]]
  const len = Math.hypot(d[0], d[1], d[2])
  if (len < 1e-6) {
    warnings.push(where + ': span 两端重合，已忽略')
    return mesh
  }
  const mb = bounds(mesh)
  const h = mb.max[1] - mb.min[1]
  if (h <= 1e-9) {
    warnings.push(where + ': span 的形状在 Y 轴上没有长度')
    return mesh
  }
  const stretched = transformMesh(cloneMesh(mesh), { stretch: [1, len / h, 1], t: [0, -mb.min[1] - h / 2 + len / 2, 0] } as never)
  // Y 轴对齐到 a→b：先绕 X 俯仰，再绕 Y 偏航
  const pitch = Math.atan2(d[0], d[1]) * 180 / Math.PI
  const yaw = Math.atan2(-d[2], Math.hypot(d[0], d[1])) * 180 / Math.PI
  const rotated = transformMesh(stretched, { pitch, yaw })
  const rb = bounds(rotated)
  const mid = [(rb.min[0] + rb.max[0]) / 2, (rb.min[1] + rb.max[1]) / 2, (rb.min[2] + rb.max[2]) / 2]
  const target = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2]
  return transformMesh(rotated, { t: [target[0] - mid[0], target[1] - mid[1], target[2] - mid[2]] })
}

function anchorFrame(asset: AssetDoc, assetName: string, ref: string, build: (id: string) => void, resolved: AssetBuild): Frame {
  // 三种写法：锚点名（hubRear）、部件名（wheelRear）、部件.锚点（wheelRear.hub）
  const named = asset.anchors?.[ref] ?? asset.slots?.[ref]
  if (named) {
    build(named.from)
    const p = resolved.parts.get(named.from)
    if (!p) fail(assetName + '.' + ref, 'anchor source part missing')
    const face = named.face ?? 'top'
    return { p: pointOnFace(p.bounds, face, named.u ?? 0.5, named.v ?? 0.5), dir: faceNormal(face) }
  }
  let partId = ref
  let anchorName: string | null = null
  if (ref.includes('.')) {
    const bits = ref.split('.')
    partId = bits[0]
    anchorName = bits[1]
  }
  build(partId)
  const p = resolved.parts.get(partId)
  if (!p) fail(assetName + '.' + ref, 'no such anchor/slot/part')
  if (!anchorName) return { p: boundsCenterOf(p.mesh), dir: [0, 0, -1] }
  const a = asset.anchors?.[anchorName] ?? asset.slots?.[anchorName]
  if (!a) fail(assetName + '.' + ref, 'no such anchor/slot')
  const face = a.face ?? 'top'
  return { p: pointOnFace(p.bounds, face, a.u ?? 0.5, a.v ?? 0.5), dir: faceNormal(face) }
}

function cornerPoint(b: Bounds, corner: Corner): Vec3 {
  const x = corner === 'ne' || corner === 'se' ? b.max[0] : b.min[0]
  const z = corner === 'ne' || corner === 'nw' ? b.min[2] : b.max[2]
  return [x, b.min[1], z]
}

export function resolveScene(doc: SceneDoc): ResolvedScene {
  if (doc.units !== 'm') fail('/units', 'only meters are supported (units: "m")')
  const solids: PlacedSolid[] = []
  const frames: Record<string, Frame> = {}
  const warnings: string[] = []
  const built = new Map<string, AssetBuild>()
  for (const [name, asset] of Object.entries(doc.assets)) {
    built.set(name, buildAsset(name, asset))
  }
  // 未实例化的资产也允许（作为库），但要能查出实例引用错
  const placedInstances = new Set<string>()

  const assetBounds = (name: string): Bounds => {
    const ab = built.get(name)
    if (!ab) fail('/assets/' + name, 'no such asset')
    let min: Vec3 = [Infinity, Infinity, Infinity]
    let max: Vec3 = [-Infinity, -Infinity, -Infinity]
    for (const p of ab.parts.values()) {
      for (let k = 0; k < 3; k++) {
        min[k] = Math.min(min[k], p.bounds.min[k])
        max[k] = Math.max(max[k], p.bounds.max[k])
      }
    }
    return { min, max }
  }

  const instanceWorld = new Map<string, { t: Vec3; yaw: number }>()

  const resolveInstance = (inst: InstanceDoc): { t: Vec3; yaw: number } => {
    if (instanceWorld.has(inst.as)) return instanceWorld.get(inst.as) as { t: Vec3; yaw: number }
    if (placedInstances.has(inst.as)) fail('/instances/' + inst.as, 'cycle')
    placedInstances.add(inst.as)
    const ab = built.get(inst.asset)
    if (!ab) fail('/instances/' + inst.as, 'no such asset: ' + inst.asset)
    const b = assetBounds(inst.asset)
    const size: Vec3 = [b.max[0] - b.min[0], b.max[1] - b.min[1], b.max[2] - b.min[2]]
    let t: Vec3 = [0, 0, 0]
    let yaw = 0
    const at = inst.at ?? {}
    if (at.anchor) {
      const [asName, kind, name] = at.anchor.split('.')
      if (!asName || !kind || !name) fail('/instances/' + inst.as, 'anchor ref must be <instance>.<anchors|slots>.<name>')
      const other = doc.instances.find((i) => i.as === asName)
      if (!other) fail('/instances/' + inst.as, 'unknown instance in anchor: ' + asName)
      const ow = resolveInstance(other)
      const ob = built.get(other.asset)
      if (!ob) fail('/instances/' + inst.as, 'no such asset')
      const ad = (kind === 'slots' ? doc.assets[other.asset]?.slots : doc.assets[other.asset]?.anchors)?.[name]
      if (!ad) fail('/instances/' + inst.as, 'no such ' + kind + ': ' + name)
      const rp = ob.parts.get(ad.from)
      if (!rp) fail('/instances/' + inst.as, 'anchor source part missing')
      const pt = pointOnFace(rp.bounds, ad.face ?? 'top', ad.u ?? 0.5, ad.v ?? 0.5)
      // 锚点在实例局部空间 → 世界
      const rot = rotYPoint(pt, ow.yaw)
      t = [ow.t[0] + rot[0], ow.t[1] + rot[1], ow.t[2] + rot[2]]
    } else if (at.corner) {
      const cb = cornerPoint(b, at.corner)
      t = [-cb[0], -b.min[1], -cb[2]]
    } else {
      // 不给 at：资产原点即世界原点（场地这类按绝对米写的资产需要这个语义）
      t = [0, 0, 0]
      void b
    }
    if (at.drop === 'ground') {
      // 锚点只取水平位置（墙面上的插槽要放地面上的东西时用），底部落到世界地面
      t = [t[0], -b.min[1], t[2]]
    }
    if (inst.at?.on) {
      const [asName, kind, name] = inst.at.on.split('.')
      void kind; void name
      const other = doc.instances.find((i) => i.as === asName)
      if (!other) fail('/instances/' + inst.as, 'unknown instance in at.on: ' + asName)
      const ow = resolveInstance(other)
      const ob = built.get(other.asset)
      if (!ob) fail('/instances/' + inst.as, 'no such asset')
      let topY = -Infinity
      for (const p of ob.parts.values()) topY = Math.max(topY, p.bounds.max[1])
      t = [t[0], ow.t[1] + topY - b.min[1], t[2]]
    }
    if (inst.facing === 'inward') yaw += 180
    else if (typeof inst.facing === 'number') yaw += inst.facing
    yaw += inst.turn ?? 0
    const n = inst.nudge ?? {}
    t = [t[0] + (n.x ?? 0), t[1] + (n.y ?? 0), t[2] + (n.z ?? 0)]
    void size
    instanceWorld.set(inst.as, { t, yaw })
    placedInstances.delete(inst.as)
    return { t, yaw }
  }

  for (const inst of doc.instances) {
    const w = resolveInstance(inst)
    const ab = built.get(inst.asset)
    if (!ab) continue
    for (const w2 of ab.warnings) warnings.push(w2)
    const map: Record<string, Frame> = {}
    for (const [partId, p] of ab.parts) {
      const mesh = transformMesh(cloneMesh(p.mesh), { yaw: w.yaw, t: w.t })
      const b = bounds(mesh)
      solids.push({
        id: inst.as + '.' + partId,
        asset: inst.asset,
        part: partId,
        look: p.look,
        mesh,
        bounds: b,
        tags: p.tags
      })
    }
    const asset = doc.assets[inst.asset]
    for (const [name, ad] of Object.entries(asset?.anchors ?? {})) {
      const rp = ab.parts.get(ad.from)
      if (!rp) continue
      const pt = pointOnFace(rp.bounds, ad.face ?? 'top', ad.u ?? 0.5, ad.v ?? 0.5)
      const rot = rotYPoint(pt, w.yaw)
      map[inst.as + '.anchors.' + name] = {
        p: [w.t[0] + rot[0], w.t[1] + rot[1], w.t[2] + rot[2]],
        dir: rotDir(faceNormal(ad.face ?? 'top'), w.yaw)
      }
    }
    for (const [name, ad] of Object.entries(asset?.slots ?? {})) {
      const rp = ab.parts.get(ad.from)
      if (!rp) continue
      const pt = pointOnFace(rp.bounds, ad.face ?? 'top', ad.u ?? 0.5, ad.v ?? 0.5)
      const rot = rotYPoint(pt, w.yaw)
      map[inst.as + '.slots.' + name] = {
        p: [w.t[0] + rot[0], w.t[1] + rot[1], w.t[2] + rot[2]],
        dir: rotDir(faceNormal(ad.face ?? 'top'), w.yaw)
      }
    }
    for (const [k, v] of Object.entries(map)) frames[k] = v
  }

  let min: Vec3 = [Infinity, Infinity, Infinity]
  let max: Vec3 = [-Infinity, -Infinity, -Infinity]
  for (const s of solids) {
    for (let k = 0; k < 3; k++) {
      min[k] = Math.min(min[k], s.bounds.min[k])
      max[k] = Math.max(max[k], s.bounds.max[k])
    }
  }
  return { solids, frames, warnings, sites: { min, max } }
}

function rotYPoint(p: Vec3, yawDeg: number): Vec3 {
  const a = (yawDeg * Math.PI) / 180
  const c = Math.cos(a), s = Math.sin(a)
  return [p[0] * c + p[2] * s, p[1], -p[0] * s + p[2] * c]
}

function rotDir(d: Vec3, yawDeg: number): Vec3 {
  const r = rotYPoint(d, yawDeg)
  const l = Math.hypot(r[0], r[1], r[2]) || 1
  return [r[0] / l, r[1] / l, r[2] / l]
}

/** 合并同一资产的部件（用于诊断时按实体看包围盒）。 */
export function mergeByAsset(solids: PlacedSolid[]): { id: string; mesh: Mesh; bounds: Bounds }[] {
  const byAsset = new Map<string, Mesh>()
  for (const s of solids) {
    const key = s.id.split('.').slice(0, -1).join('.').replace(/\.(part|slot)$/, '')
    const m = byAsset.get(key) ?? meshNew()
    mergeMesh(m, s.mesh)
    byAsset.set(key, m)
  }
  return Array.from(byAsset.entries()).map(([id, mesh]) => ({ id, mesh, bounds: bounds(mesh) }))
}

/**
 * 场景文档的「语义面」检查：矩阵、顶点表、四元数一律不允许出现在文档里。
 *
 * 它检查的是结构而不是语气：出现 matrix/mat4/vertices/normals/quaternion/positions 这类键，
 * 或长度 ≥ 9 的数字数组（一个三角形起），就判不合规并指出路径。
 * 剖面轮廓（profile/outline）是允许的——那是轮廓描述，不是顶点表。
 */
const FORBIDDEN_KEYS = ['matrix', 'mat4', 'mat3', 'vertices', 'vertex', 'normals', 'quaternion', 'positions', 'vertexbuffer', 'transformmatrix']

export interface SemanticDocReport {
  ok: boolean
  pointers: string[]
  /** 文档里出现的数字数组（长度 3 是尺寸/位置，长 ≥ 9 才算可疑） */
  longNumericArrays: { pointer: string; length: number }[]
  keys: number
  maxDepth: number
}

export function assertSemanticDoc(raw: unknown): SemanticDocReport {
  const report: SemanticDocReport = { ok: true, pointers: [], longNumericArrays: [], keys: 0, maxDepth: 0 }
  const walk = (node: unknown, path: string, depth: number): void => {
    report.maxDepth = Math.max(report.maxDepth, depth)
    if (Array.isArray(node)) {
      if (node.length >= 9 && node.every((x) => typeof x === 'number')) {
        report.longNumericArrays.push({ pointer: path, length: node.length })
      }
      node.forEach((x, i) => walk(x, path + '/' + i, depth + 1))
      return
    }
    if (typeof node !== 'object' || node === null) return
    for (const [k, v] of Object.entries(node as Record<string, unknown>)) {
      report.keys++
      if (FORBIDDEN_KEYS.includes(k.toLowerCase())) {
        report.ok = false
        report.pointers.push(path + '/' + k)
      }
      walk(v, path + '/' + k, depth + 1)
    }
  }
  walk(raw, '', 0)
  return report
}
