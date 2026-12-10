/**
 * 软件光栅渲染器：z-buffer + 阴影贴图 + 平面反射 + 玻璃透明 + 自发光 + 后处理曝光。
 *
 * 只做单帧。不是通用光栅器：没有 mipmap、没有贴图采样器、没有延迟着色的 G-Buffer，
 * 因为这一层要证明的是「语义建模能不能出图」，不是复用 GPU 管线。
 *
 * 线性空间里算，最后一步才 tonemap + gamma；曝光由这张图自己解（见 solveExposure）。
 */
import type { PlacedSolid } from '../assembly/scene.ts'
import type { Camera } from '../camera/frame.ts'
import type { Decal, Material } from '../look/materials.ts'
import { MATERIALS } from '../look/materials.ts'
import type { SolvedLighting } from '../look/lighting.ts'
import type { Vec3 } from '../mesh/mesh.ts'
import { sampleStrokes } from './font-stroke.ts'

export interface PracticalLightDoc {
  at: string
  role: 'street-lamp' | 'entrance' | 'interior'
  /** 位置（世界坐标，由锚点解析而来） */
  p: Vec3
  /** 朝向（灯头指向，可选；点光忽略） */
  dir?: Vec3
}

export interface RenderInput {
  solids: PlacedSolid[]
  camera: Camera
  lighting: SolvedLighting
  points?: PracticalLightDoc[]
  /** 地面反射平面高度（米） */
  groundY?: number
  shadowRes?: number
  /** 反射开关（诊断/对照用） */
  reflection?: boolean
  /** 按材质名覆写（招牌文字这类由场景给、材质表给默认值的字段） */
  materialsOverride?: Record<string, Partial<Material>>
}

export interface RenderStats {
  width: number
  height: number
  triangles: number
  drawnTriangles: number
  glassTriangles: number
  lights: number
  shadowRes: number
  ms: number
  exposure: number
  ev: number
  meanLuma: number
  clippedHighlight: number
  clippedShadow: number
  reflection: boolean
  materials: number
  /** 反射缓冲里非零像素比例（0 说明反射通道其实什么都没画） */
  reflectionCoverage: number
  /** 遮蔽后间接光的平均保留比例（1 = 没有遮蔽） */
  aoMean: number
}

export interface RasterImage {
  width: number
  height: number
  data: Uint8ClampedArray
}

interface MatResolved extends Material {
  name: string
  index: number
  /** 自发光按本次光源解算缩放后的值 */
  emis: [number, number, number]
  /** 材质级反射权重（地面） */
  refl: number
}

const TAU = Math.PI * 2
const clamp01 = (v: number): number => (v < 0 ? 0 : v > 1 ? 1 : v)

function smoothstep(a: number, b: number, x: number): number {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)))
  return t * t * (3 - 2 * t)
}

/** 两级值噪声：水洼形状与水面平整度都用它（确定性，无 Math.random）。 */
function fbm2(x: number, y: number): number {
  let v = 0, amp = 0.5, fx = x, fy = y
  for (let o = 0; o < 3; o++) {
    const x0 = Math.floor(fx), y0 = Math.floor(fy)
    const u = fx - x0, w = fy - y0
    const su = u * u * (3 - 2 * u), sw = w * w * (3 - 2 * w)
    const n = (hash2(x0, y0) * (1 - su) + hash2(x0 + 1, y0) * su) * (1 - sw) +
      (hash2(x0, y0 + 1) * (1 - su) + hash2(x0 + 1, y0 + 1) * su) * sw
    v += n * amp
    amp *= 0.5
    fx *= 2.03
    fy *= 2.03
  }
  return v
}

function hash2(x: number, y: number): number {
  let h = Math.sin(x * 127.1 + y * 311.7) * 43758.5453
  h -= Math.floor(h)
  return h
}

/** 程序化纹理：返回反照率乘数（0.7–1.3）。全部按米制 UV 采样，不读任何位图。 */
function patternScale(kind: string | undefined, u: number, v: number, grain: number): number {
  const g = grain || 0.5
  switch (kind) {
    case 'tiles': {
      const fu = (u / g) % 1
      const fv = (v / g) % 1
      const line = Math.min(fu, 1 - fu, fv, 1 - fv)
      const edge = line < 0.02 ? 0.55 : 1.0
      const shift = ((Math.floor(u / g) + Math.floor(v / g)) % 2) * 0.06
      return edge * (0.92 + shift)
    }
    case 'plank': {
      const row = Math.floor(v / (g * 0.4))
      const off = hash2(row, 1) * 10
      const fu = ((u + off) / (g * 3)) % 1
      const seam = Math.min(fu, 1 - fu) < 0.015 ? 0.6 : 1
      return seam * (0.85 + hash2(row, 2) * 0.3)
    }
    case 'goods': {
      // 货架商品：横向按层（0.34m 一层），层内竖着排商品（0.07m 一根），每根色独立
      const row = Math.floor(v / 0.34)
      const bar = Math.floor(u / (g * 0.42))
      const fu = (u / (g * 0.42)) % 1
      const fv = (v / 0.34) % 1
      const shelfGap = fv < 0.14 ? 0.25 : 1
      const barGap = fu < 0.12 ? 0.45 : 1
      return shelfGap * barGap * (0.5 + hash2(bar, row * 3.1) * 1.0)
    }
    case 'grain': {
      // 骨料/木纹级的细噪点：暗部要靠它才有细节密度（参考图中位块的局部标准差是 0.0014，不是 0）
      const gx = u / (g * 0.32), gy = v / (g * 0.32)
      const x0 = Math.floor(gx), y0 = Math.floor(gy)
      const fx = gx - x0, fy = gy - y0
      const sx = fx * fx * (3 - 2 * fx)
      const sy = fy * fy * (3 - 2 * fy)
      const n = (hash2(x0, y0) * (1 - sx) + hash2(x0 + 1, y0) * sx) * (1 - sy) +
        (hash2(x0, y0 + 1) * (1 - sx) + hash2(x0 + 1, y0 + 1) * sx) * sy
      return 0.74 + n * 0.5
    }
    case 'weave': {
      return 0.9 + 0.1 * Math.sin((u + v) / g * TAU)
    }
    case 'stripe': {
      return (u / g) % 1 < 0.5 ? 1.15 : 0.85
    }
    default:
      return 1
  }
}

function goodsColor(u: number, v: number, grain: number): [number, number, number] {
  const cu = Math.floor(u / (grain * 0.42))
  const cv = Math.floor(v / 0.34)
  const h = hash2(cu * 1.7, cv * 2.3)
  const palettes: [number, number, number][] = [
    [0.55, 0.10, 0.08], [0.10, 0.22, 0.55], [0.60, 0.45, 0.06], [0.08, 0.35, 0.18],
    [0.45, 0.10, 0.40], [0.62, 0.30, 0.05], [0.75, 0.70, 0.60], [0.15, 0.15, 0.15]
  ]
  return palettes[Math.floor(h * palettes.length) % palettes.length]
}

class Raster {
  width: number
  height: number
  hdr: Float32Array
  depth: Float32Array
  matId: Int16Array
  /** 屏幕空间世界坐标（反射合成与雾气要用） */
  hit: Uint8Array
  /** 法线缓冲：SSAO 用（没有它 AO 只能靠猜朝向） */
  nrm: Float32Array
  /** 间接光缓冲（环境 + VPL）：AO 算完后统一乘进去 */
  ind: Float32Array

  constructor(w: number, h: number) {
    this.width = w
    this.height = h
    this.hdr = new Float32Array(w * h * 3)
    this.depth = new Float32Array(w * h).fill(Infinity)
    this.matId = new Int16Array(w * h).fill(-1)
    this.hit = new Uint8Array(w * h)
    this.nrm = new Float32Array(w * h * 3)
    this.ind = new Float32Array(w * h * 3)
  }
}

function normalize(v: Vec3): Vec3 {
  const l = Math.hypot(v[0], v[1], v[2]) || 1
  return [v[0] / l, v[1] / l, v[2] / l]
}
function sub(a: Vec3, b: Vec3): Vec3 { return [a[0] - b[0], a[1] - b[1], a[2] - b[2]] }
function cross(a: Vec3, b: Vec3): Vec3 { return [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]] }
function dot(a: Vec3, b: Vec3): number { return a[0] * b[0] + a[1] * b[1] + a[2] * b[2] }

interface Flat {
  tri: number
  P: Float64Array
  N: Float64Array
  UV: Float64Array
  BOX: Float32Array
  MAT: Int32Array
  FLAG: Uint8Array
  bounds: { min: Vec3; max: Vec3 }
}

function flatten(solids: PlacedSolid[], mats: MatResolved[]): Flat {
  const index = new Map<string, number>()
  mats.forEach((m, i) => index.set(m.name, i))
  let tri = 0
  for (const s of solids) tri += s.mesh.tri.length / 3
  const P = new Float64Array(tri * 9)
  const N = new Float64Array(tri * 9)
  const UV = new Float64Array(tri * 6)
  const BOX = new Float32Array(tri * 4)
  const MAT = new Int32Array(tri)
  const FLAG = new Uint8Array(tri)
  let t = 0
  const min: Vec3 = [Infinity, Infinity, Infinity]
  const max: Vec3 = [-Infinity, -Infinity, -Infinity]
  for (const s of solids) {
    const m = s.mesh
    let u0 = Infinity, v0 = Infinity, u1 = -Infinity, v1 = -Infinity
    for (let i = 0; i < m.uv.length; i += 2) {
      u0 = Math.min(u0, m.uv[i]); u1 = Math.max(u1, m.uv[i])
      v0 = Math.min(v0, m.uv[i + 1]); v1 = Math.max(v1, m.uv[i + 1])
    }
    if (!Number.isFinite(u0)) { u0 = 0; v0 = 0; u1 = 1; v1 = 1 }
    const mi = index.get(s.look) ?? -1
    for (let k = 0; k < m.tri.length; k += 3) {
      for (let c = 0; c < 3; c++) {
        const vi = m.tri[k + c]
        P[t * 9 + c * 3] = m.p[vi * 3]
        P[t * 9 + c * 3 + 1] = m.p[vi * 3 + 1]
        P[t * 9 + c * 3 + 2] = m.p[vi * 3 + 2]
        N[t * 9 + c * 3] = m.n[vi * 3]
        N[t * 9 + c * 3 + 1] = m.n[vi * 3 + 1]
        N[t * 9 + c * 3 + 2] = m.n[vi * 3 + 2]
        UV[t * 6 + c * 2] = m.uv[vi * 2]
        UV[t * 6 + c * 2 + 1] = m.uv[vi * 2 + 1]
        for (let a = 0; a < 3; a++) {
          const val = m.p[vi * 3 + a]
          if (val < min[a]) min[a] = val
          if (val > max[a]) max[a] = val
        }
      }
      BOX[t * 4] = u0; BOX[t * 4 + 1] = v0; BOX[t * 4 + 2] = Math.max(u1 - u0, 1e-4); BOX[t * 4 + 3] = Math.max(v1 - v0, 1e-4)
      MAT[t] = mi
      FLAG[t] = (m.smooth[k / 3] ? 1 : 0) | (m.double[k / 3] ? 2 : 0)
      t++
    }
  }
  return { tri, P, N, UV, BOX, MAT, FLAG, bounds: { min, max } }
}

export function renderScene(input: RenderInput): { image: RasterImage; stats: RenderStats } {
  const t0 = Date.now()
  const cam = input.camera
  const W = cam.width
  const H = cam.height
  const L = input.lighting
  const pp = L.preset
  const signScale = L.signScale * pp.signBoost

  // ---- 材质表（一次性解析本次的自发光缩放）
  const mats: MatResolved[] = []
  const seen = new Set<string>()
  for (const s of input.solids) {
    if (seen.has(s.look)) continue
    seen.add(s.look)
    const base = { ...(MATERIALS[s.look] ?? MATERIALS['concrete.cold']), ...(input.materialsOverride?.[s.look] ?? {}) }
    const isSign = s.look.startsWith('sign.')
    const isInterior = s.look.startsWith('interior.')
    const emisScale = isSign ? signScale : isInterior ? L.interiorScale : 1
    const e: [number, number, number] = base.emissive
      ? [base.emissive[0] * emisScale, base.emissive[1] * emisScale, base.emissive[2] * emisScale]
      : [0, 0, 0]
    mats.push({ ...base, name: s.look, index: mats.length, emis: e, refl: base.reflect ?? 0 })
  }
  const flat = flatten(input.solids, mats)

  // ---- 相机基
  const fwd = normalize(sub(cam.target, cam.eye))
  const right = normalize(cross(fwd, [0, 1, 0]))
  const up = cross(right, fwd)
  const tanX = Math.tan((cam.fovX * Math.PI) / 360)
  const tanY = tanX / (W / H)

  // ---- 光源
  const keyDir = normalize([Math.cos((L.keyEl * Math.PI) / 180) * Math.sin((L.keyAz * Math.PI) / 180), Math.sin((L.keyEl * Math.PI) / 180), Math.cos((L.keyEl * Math.PI) / 180) * Math.cos((L.keyAz * Math.PI) / 180)])
  const keyColor: Vec3 = [L.keyColor[0] * L.keyIntensity, L.keyColor[1] * L.keyIntensity, L.keyColor[2] * L.keyIntensity]
  const fillDir = normalize([Math.cos((pp.fill.el * Math.PI) / 180) * Math.sin((pp.fill.az * Math.PI) / 180), Math.sin((pp.fill.el * Math.PI) / 180), Math.cos((pp.fill.el * Math.PI) / 180) * Math.cos((pp.fill.az * Math.PI) / 180)])
  const fillColor: Vec3 = [pp.fill.color[0] * pp.fill.intensity, pp.fill.color[1] * pp.fill.intensity, pp.fill.color[2] * pp.fill.intensity]

  const points: { p: Vec3; c: Vec3; i: number; r: number; role: string }[] = []
  for (const pl of input.points ?? []) {
    const preset = pp.practicals.find((x) => x.at === pl.role)
    if (pl.role === 'interior') {
      // 室内不再用「均匀点光」照亮：那会把货架、墙、地板拉成同一块灰。
      // 室内的层次交给灯箱的 VPL（一次弹射）+ AO；这里只留一盏很弱的近距离补光，避免全黑死角。
      const c = pp.interior.color
      const scale = pp.interior.intensity * L.interiorScale * 0.18
      points.push({ p: pl.p, c: [c[0] * scale, c[1] * scale, c[2] * scale], i: 1, r: 3.2, role: pl.role })
    } else if (preset) {
      points.push({ p: pl.p, c: [preset.color[0] * preset.intensity, preset.color[1] * preset.intensity, preset.color[2] * preset.intensity], i: 1, r: preset.radius, role: pl.role })
    }
  }

  // ---- 阴影贴图（主光方向，正交投影覆盖场景）
  const shadowRes = input.shadowRes ?? pp.key.shadowRes ?? 1024
  const shadowEnabled = pp.key.shadow
  const shadow = shadowEnabled ? new Float32Array(shadowRes * shadowRes).fill(Infinity) : null
  const lightBasisR = normalize(cross(keyDir, [0, 1, 0]))
  const lightBasisU = cross(lightBasisR, keyDir)
  const b = flat.bounds
  const corners: Vec3[] = []
  for (const x of [b.min[0], b.max[0]]) {
    for (const y of [b.min[1], b.max[1]]) {
      for (const z of [b.min[2], b.max[2]]) corners.push([x, y, z])
    }
  }
  let sMinX = Infinity, sMaxX = -Infinity, sMinY = Infinity, sMaxY = -Infinity, sMinZ = Infinity, sMaxZ = -Infinity
  for (const c of corners) {
    const x = dot(c, lightBasisR), y = dot(c, lightBasisU), z = dot(c, keyDir)
    sMinX = Math.min(sMinX, x); sMaxX = Math.max(sMaxX, x)
    sMinY = Math.min(sMinY, y); sMaxY = Math.max(sMaxY, y)
    sMinZ = Math.min(sMinZ, z); sMaxZ = Math.max(sMaxZ, z)
  }
  const shW = Math.max(sMaxX - sMinX, 0.1)
  const shH = Math.max(sMaxY - sMinY, 0.1)
  const shScaleX = shadowRes / shW
  const shScaleY = shadowRes / shH

  if (shadow) {
    for (let t = 0; t < flat.tri; t++) {
      const mat = mats[flat.MAT[t]]
      if (mat.transmission && mat.transmission > 0.05) continue
      const proj: number[] = []
      let ok = true
      for (let c = 0; c < 3; c++) {
        const x = flat.P[t * 9 + c * 3], y = flat.P[t * 9 + c * 3 + 1], z = flat.P[t * 9 + c * 3 + 2]
        const lx = dot([x, y, z], lightBasisR)
        const ly = dot([x, y, z], lightBasisU)
        const lz = dot([x, y, z], keyDir) - sMinZ
        proj.push((lx - sMinX) * shScaleX, (ly - sMinY) * shScaleY, lz)
        if (lz < -1) ok = false
      }
      if (!ok) continue
      rasterDepth(shadow, shadowRes, shadowRes, proj[0], proj[1], proj[2], proj[3], proj[4], proj[5], proj[6], proj[7], proj[8])
    }
  }

  const raster = new Raster(W, H)
  const drawnRef = { count: 0, glass: 0 }

  // ---- 一次弹射点光源：把自发光面片按面积采样成 8 个 VPL
  const vpls = buildVPLs(flat, mats, 8)

  // ---- 反射缓冲（半分辨率，同一相机）
  const groundY = input.groundY ?? 0
  const useRefl = input.reflection !== false && pp.ground.wetness > 0.01
  let refl: Raster | null = null
  if (useRefl) {
    const rw = Math.max(2, Math.floor(W / 2))
    const rh = Math.max(2, Math.floor(H / 2))
    refl = new Raster(rw, rh)
    const savedEye = cam.eye
    void savedEye
    // 只渲非地面、非玻璃
    const ctxRefl = makeCtx(rw, rh, tanX, tanY, fwd, right, up, cam.eye, W / rw)
    // 反射通道也要有自己的光栅目标与材质表，否则 drawTri 第一行就返回（上一版这里漏了，缓冲全空）
    ctxRefl.raster = refl
    ctxRefl.mats = mats
    for (let t = 0; t < flat.tri; t++) {
      const mat = mats[flat.MAT[t]]
      if (mat.refl > 0.01) continue
      if (mat.transmission && mat.transmission > 0.05) continue
      drawTri(ctxRefl, flat, t, { keyDir: [keyDir[0], -keyDir[1], keyDir[2]], keyColor, fillDir, fillColor, points, shadow: null, shadowRes, shScaleX, shScaleY, sMinX, sMinY, sMinZ, lightBasisR, lightBasisU, fogColor: pp.fog.color, fogDensity: pp.fog.density, mirrorY: groundY, ambSky: pp.sky, ambientScale: 0.55, emissive: true, vpls })
    }
  }
  const reflBlur = refl ? blurVertical(refl.hdr, refl.width, refl.height, 6) : null

  // ---- 主通道：不透明
  const ctx = makeCtx(W, H, tanX, tanY, fwd, right, up, cam.eye, 1)
  ctx.raster = raster
  ctx.refl = refl
  ctx.reflBlur = reflBlur
  ctx.mats = mats
  ctx.groundY = groundY
  ctx.reflStrength = pp.ground.wetness
  const glass: number[] = []
  for (let t = 0; t < flat.tri; t++) {
    const mat = mats[flat.MAT[t]]
    if (mat.transmission && mat.transmission > 0.05) { glass.push(t); continue }
    drawTri(ctx, flat, t, { keyDir, keyColor, fillDir, fillColor, points, shadow, shadowRes, shScaleX, shScaleY, sMinX, sMinY, sMinZ, lightBasisR, lightBasisU, fogColor: pp.fog.color, fogDensity: pp.fog.density, mirrorY: null, ambSky: pp.sky, ambientScale: pp.ambient, emissive: true, vpls })
    drawnRef.count++
  }

  // ---- 玻璃之前先拍一张不透明通道快照（折射采样用）
  const opaqueSnapshot = raster.hdr.slice()

  // ---- 透明通道：按深度从远到近
  glass.sort((a, c) => triDepth(flat, c, cam.eye) - triDepth(flat, a, cam.eye))
  for (const t of glass) {
    drawTri(ctx, flat, t, { keyDir, keyColor, fillDir, fillColor, points, shadow, shadowRes, shScaleX, shScaleY, sMinX, sMinY, sMinZ, lightBasisR, lightBasisU, fogColor: pp.fog.color, fogDensity: pp.fog.density, mirrorY: null, ambSky: pp.sky, ambientScale: pp.ambient, emissive: true, glass: true, vpls, bg: opaqueSnapshot })
    drawnRef.glass++
  }

  // ---- 屏幕空间 AO：整张深度/法线就绪后再压间接光（这是室内层次与接触阴影的来源）
  const aoMap = computeAO(raster, fwd, right, up, cam.eye, tanX, tanY)
  let aoSum = 0
  let aoN = 0
  for (let i = 0; i < W * H; i++) {
    if (!raster.hit[i]) continue
    const a = aoMap[i]
    aoSum += a
    aoN++
    raster.hdr[i * 3] += raster.ind[i * 3] * a
    raster.hdr[i * 3 + 1] += raster.ind[i * 3 + 1] * a
    raster.hdr[i * 3 + 2] += raster.ind[i * 3 + 2] * a
  }
  const aoMean = aoN ? aoSum / aoN : 1

  // ---- 天空（未被覆盖的像素）
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const i = y * W + x
      if (raster.hit[i]) continue
      const ndcX = (x / W) * 2 - 1
      const ndcY = 1 - (y / H) * 2
      const d = normalize([
        fwd[0] + right[0] * ndcX * tanX + up[0] * ndcY * tanY,
        fwd[1] + right[1] * ndcX * tanX + up[1] * ndcY * tanY,
        fwd[2] + right[2] * ndcX * tanX + up[2] * ndcY * tanY
      ])
      const t = clamp01(d[1] * 1.6 + 0.15)
      const col: Vec3 = [
        pp.sky.horizon[0] + (pp.sky.zenith[0] - pp.sky.horizon[0]) * t,
        pp.sky.horizon[1] + (pp.sky.zenith[1] - pp.sky.horizon[1]) * t,
        pp.sky.horizon[2] + (pp.sky.zenith[2] - pp.sky.horizon[2]) * t
      ]
      raster.hdr[i * 3] = col[0]
      raster.hdr[i * 3 + 1] = col[1]
      raster.hdr[i * 3 + 2] = col[2]
    }
  }

  // ---- 曝光解算（对数平均亮度，排除天空）
  const { exposure, meanLuma } = solveExposure(raster, mats, L)

  // ---- 辉光（招牌与灯头的光晕）
  const bloom = makeBloom(raster, W, H, exposure)
  for (let i = 0; i < W * H * 3; i++) raster.hdr[i] += bloom[i]

  // ---- tonemap + gamma + 灯头光斑
  const out = new Uint8ClampedArray(W * H * 4)
  let clippedHi = 0
  let clippedLo = 0
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const i = y * W + x
      let r = raster.hdr[i * 3] * exposure
      let g = raster.hdr[i * 3 + 1] * exposure
      let bl = raster.hdr[i * 3 + 2] * exposure
      if (r > 1) clippedHi++
      else if (r < 0.004) clippedLo++
      r = aces(r); g = aces(g); bl = aces(bl)
      const vx = (x / W - 0.5) * 2
      const vy = (y / H - 0.5) * 2
      const vig = 1 - 0.22 * (vx * vx + vy * vy) * 0.6
      r = Math.pow(clamp01(r * vig), 1 / 2.2)
      g = Math.pow(clamp01(g * vig), 1 / 2.2)
      bl = Math.pow(clamp01(bl * vig), 1 / 2.2)
      // 胶片颗粒：确定性哈希，不是随机。没有它，大片暗部在统计上是「零方差」，
      // 与参考图的暗部噪点对不上，视觉上也会显得像塑料。
      const grain = (hash2(x * 0.731, y * 0.917) - 0.5) * (0.0055 + 0.02 * Math.max(0, 0.12 - r))
      r += grain
      g += grain
      bl += grain * 1.05
      out[i * 4] = r * 255
      out[i * 4 + 1] = g * 255
      out[i * 4 + 2] = bl * 255
      out[i * 4 + 3] = 255
    }
  }
  // 灯头光斑：加在 tonemap 之后（它是眩光，不是场景辐照）
  for (const p of points) {
    if (p.role === 'interior') continue
    addGlow(out, W, H, p.p, cam, p.c, p.role === 'street-lamp' ? 1 : 0.55)
  }

  let reflCovered = 0
  if (refl) {
    for (let i = 0; i < refl.hdr.length; i += 3) {
      if (refl.hdr[i] + refl.hdr[i + 1] + refl.hdr[i + 2] > 1e-5) reflCovered++
    }
    reflCovered /= refl.hdr.length / 3
  }
  const stats: RenderStats = {
    reflectionCoverage: reflCovered,
    width: W, height: H,
    triangles: flat.tri,
    drawnTriangles: drawnRef.count,
    glassTriangles: drawnRef.glass,
    lights: 2 + points.length,
    shadowRes: shadowEnabled ? shadowRes : 0,
    ms: Date.now() - t0,
    exposure,
    ev: Math.log2(exposure),
    meanLuma,
    clippedHighlight: clippedHi / (W * H),
    clippedShadow: clippedLo / (W * H),
    reflection: !!refl,
    materials: mats.length,
    aoMean
  }
  return { image: { width: W, height: H, data: out }, stats }
}

function aces(x: number): number {
  const v = Math.max(0, x)
  return clamp01((v * (2.51 * v + 0.03)) / (v * (2.43 * v + 0.59) + 0.14))
}

function triDepth(flat: Flat, t: number, eye: Vec3): number {
  const cx = (flat.P[t * 9] + flat.P[t * 9 + 3] + flat.P[t * 9 + 6]) / 3
  const cy = (flat.P[t * 9 + 1] + flat.P[t * 9 + 4] + flat.P[t * 9 + 7]) / 3
  const cz = (flat.P[t * 9 + 2] + flat.P[t * 9 + 5] + flat.P[t * 9 + 8]) / 3
  return Math.hypot(cx - eye[0], cy - eye[1], cz - eye[2])
}

/** 阴影贴图用的纯深度光栅（1/z 越小越近）。 */
function rasterDepth(buf: Float32Array, w: number, h: number, x0: number, y0: number, z0: number, x1: number, y1: number, z1: number, x2: number, y2: number, z2: number): void {
  const minX = Math.max(0, Math.floor(Math.min(x0, x1, x2)))
  const maxX = Math.min(w - 1, Math.ceil(Math.max(x0, x1, x2)))
  const minY = Math.max(0, Math.floor(Math.min(y0, y1, y2)))
  const maxY = Math.min(h - 1, Math.ceil(Math.max(y0, y1, y2)))
  if (minX > maxX || minY > maxY) return
  const area = (x1 - x0) * (y2 - y0) - (x2 - x0) * (y1 - y0)
  if (Math.abs(area) < 1e-9) return
  const inv = 1 / area
  for (let y = minY; y <= maxY; y++) {
    for (let x = minX; x <= maxX; x++) {
      const px = x + 0.5, py = y + 0.5
      const w0 = ((x1 - px) * (y2 - py) - (x2 - px) * (y1 - py)) * inv
      const w1 = ((x2 - px) * (y0 - py) - (x0 - px) * (y2 - py)) * inv
      const w2 = 1 - w0 - w1
      if (w0 < 0 || w1 < 0 || w2 < 0) continue
      const z = w0 * z0 + w1 * z1 + w2 * z2
      const i = y * w + x
      if (z < buf[i]) buf[i] = z
    }
  }
}

interface Ctx {
  raster: Raster | null
  refl: Raster | null
  reflBlur: Float32Array | null
  mats: MatResolved[]
  groundY: number
  reflStrength: number
  w: number
  h: number
  // 相机
  tanX: number
  tanY: number
  fwd: Vec3
  right: Vec3
  up: Vec3
  eye: Vec3
  scale: number
}

function makeCtx(w: number, h: number, tanX: number, tanY: number, fwd: Vec3, right: Vec3, up: Vec3, eye: Vec3, scale: number): Ctx {
  return { raster: null, refl: null, reflBlur: null, mats: [], groundY: 0, reflStrength: 0, w, h, tanX, tanY, fwd, right, up, eye, scale }
}

interface ShadeCfg {
  keyDir: Vec3
  keyColor: Vec3
  fillDir: Vec3
  fillColor: Vec3
  points: { p: Vec3; c: Vec3; i: number; r: number; role: string }[]
  shadow: Float32Array | null
  shadowRes: number
  shScaleX: number
  shScaleY: number
  sMinX: number
  sMinY: number
  sMinZ: number
  lightBasisR: Vec3
  lightBasisU: Vec3
  fogColor: Vec3
  fogDensity: number
  mirrorY: number | null
  ambSky: { zenith: Vec3; horizon: Vec3; haze: Vec3 }
  ambientScale: number
  emissive: boolean
  glass?: boolean
  /** 自发光面片采样出来的一次弹射点光源（instant radiosity） */
  vpls: { p: Vec3; n: Vec3; c: Vec3 }[]
  /** 玻璃折射要采样的「玻璃之前」的帧（不传就用当前缓冲） */
  bg?: Float32Array
}

function drawTri(ctx: Ctx, flat: Flat, t: number, cfg: ShadeCfg): void {
  const raster = ctx.raster
  if (!raster) return
  const W = ctx.w, H = ctx.h
  const P = flat.P, N = flat.N, UV = flat.UV
  const mi = flat.MAT[t]
  const mat = ctx.mats[mi]
  if (!mat) return
  const doubleSided = (flat.FLAG[t] & 2) !== 0
  const smooth = (flat.FLAG[t] & 1) !== 0

  const sx: number[] = [], sy: number[] = [], iw: number[] = []
  let cz = 0
  for (let c = 0; c < 3; c++) {
    let x = P[t * 9 + c * 3], y = P[t * 9 + c * 3 + 1], z = P[t * 9 + c * 3 + 2]
    if (cfg.mirrorY !== null) y = 2 * cfg.mirrorY - y
    const vx = x - ctx.eye[0], vy = y - ctx.eye[1], vz = z - ctx.eye[2]
    const cx = vx * ctx.right[0] + vy * ctx.right[1] + vz * ctx.right[2]
    const cy = vx * ctx.up[0] + vy * ctx.up[1] + vz * ctx.up[2]
    const czz = vx * ctx.fwd[0] + vy * ctx.fwd[1] + vz * ctx.fwd[2]
    if (czz < 0.05) return
    cz += czz
    sx.push((cx / (czz * ctx.tanX) * 0.5 + 0.5) * W)
    sy.push((0.5 - (cy / (czz * ctx.tanY)) * 0.5) * H)
    iw.push(1 / czz)
  }
  // 镜像后屏幕绕向反了：交换两个顶点，否则重心坐标全是负的、整个反射通道会被剔空
  if (cfg.mirrorY !== null) {
    const tx = sx[1]; sx[1] = sx[2]; sx[2] = tx
    const ty2 = sy[1]; sy[1] = sy[2]; sy[2] = ty2
    const ti = iw[1]; iw[1] = iw[2]; iw[2] = ti
  }
  // 背面剔除：用几何法线对视线
  // 几何法线 = e1 × e2（e1 = p1-p0，e2 = p2-p0）。上一版三个分量写成了循环错位的一次排列，
  // 等价于把法线绕 (1,1,1) 转 120°，于是背面剔除与平面着色的法线全是错的。
  const e1x = P[t * 9 + 3] - P[t * 9]
  const e1y = P[t * 9 + 4] - P[t * 9 + 1]
  const e1z = P[t * 9 + 5] - P[t * 9 + 2]
  const e2x = P[t * 9 + 6] - P[t * 9]
  const e2y = P[t * 9 + 7] - P[t * 9 + 1]
  const e2z = P[t * 9 + 8] - P[t * 9 + 2]
  const gx = e1y * e2z - e1z * e2y
  const gy = e1z * e2x - e1x * e2z
  const gz = e1x * e2y - e1y * e2x
  const vx0 = P[t * 9] - ctx.eye[0], vy0 = P[t * 9 + 1] - ctx.eye[1], vz0 = P[t * 9 + 2] - ctx.eye[2]
  const facing = gx * vx0 + gy * vy0 + gz * vz0
  if (!doubleSided && facing > 0) return

  const minX = Math.max(0, Math.floor(Math.min(sx[0], sx[1], sx[2])))
  const maxX = Math.min(W - 1, Math.ceil(Math.max(sx[0], sx[1], sx[2])))
  const minY = Math.max(0, Math.floor(Math.min(sy[0], sy[1], sy[2])))
  const maxY = Math.min(H - 1, Math.ceil(Math.max(sy[0], sy[1], sy[2])))
  if (minX > maxX || minY > maxY) return
  const area = (sx[1] - sx[0]) * (sy[2] - sy[0]) - (sx[2] - sx[0]) * (sy[1] - sy[0])
  if (Math.abs(area) < 1e-9) return
  const invArea = 1 / area

  // 贴花抗锯齿需要「一个像素多大」：用该三角形在屏幕上的 UV 变化率估米/像素
  const sArea = Math.abs((sx[1] - sx[0]) * (sy[2] - sy[0]) - (sx[2] - sx[0]) * (sy[1] - sy[0])) * 0.5
  const uvArea = Math.abs((UV[t * 6 + 2] - UV[t * 6]) * (UV[t * 6 + 5] - UV[t * 6 + 1]) -
    (UV[t * 6 + 4] - UV[t * 6]) * (UV[t * 6 + 3] - UV[t * 6 + 1])) * 0.5
  const uvPerPx = Math.sqrt(uvArea / Math.max(1e-6, sArea))
  const emPerPx = uvPerPx / Math.max(0.02, (mat.decal?.height ?? 0.3))

  const depth = raster.depth
  const hdr = raster.hdr
  const ind = raster.ind
  const nrm = raster.nrm
  const hit = raster.hit
  const matId = raster.matId
  const isGlass = !!cfg.glass
  const reflW = ctx.refl ? ctx.refl.width : 0
  const reflH = ctx.refl ? ctx.refl.height : 0
  const reflScaleX = ctx.refl ? reflW / W : 0
  const reflScaleY = ctx.refl ? reflH / H : 0

  for (let py = minY; py <= maxY; py++) {
    for (let px = minX; px <= maxX; px++) {
      const cx = px + 0.5, cy = py + 0.5
      const w0 = ((sx[1] - cx) * (sy[2] - cy) - (sx[2] - cx) * (sy[1] - cy)) * invArea
      if (w0 < 0) continue
      const w1 = ((sx[2] - cx) * (sy[0] - cy) - (sx[0] - cx) * (sy[2] - cy)) * invArea
      if (w1 < 0) continue
      const w2 = 1 - w0 - w1
      if (w2 < 0) continue
      const pi = py * W + px
      const i0 = w0 * iw[0], i1 = w1 * iw[1], i2 = w2 * iw[2]
      const iz = i0 + i1 + i2
      const z = 1 / iz
      if (z >= depth[pi]) continue
      // 透视正确的重心
      const b0 = i0 / iz, b1 = i1 / iz, b2 = i2 / iz

      let wx = P[t * 9] * b0 + P[t * 9 + 3] * b1 + P[t * 9 + 6] * b2
      let wy = P[t * 9 + 1] * b0 + P[t * 9 + 4] * b1 + P[t * 9 + 7] * b2
      let wz = P[t * 9 + 2] * b0 + P[t * 9 + 5] * b1 + P[t * 9 + 8] * b2
      if (cfg.mirrorY !== null) wy = cfg.mirrorY - (wy - cfg.mirrorY)

      let nx: number, ny: number, nz: number
      if (smooth) {
        nx = N[t * 9] * b0 + N[t * 9 + 3] * b1 + N[t * 9 + 6] * b2
        ny = N[t * 9 + 1] * b0 + N[t * 9 + 4] * b1 + N[t * 9 + 7] * b2
        nz = N[t * 9 + 2] * b0 + N[t * 9 + 5] * b1 + N[t * 9 + 8] * b2
      } else {
        nx = gx; ny = gy; nz = gz
      }
      if (cfg.mirrorY !== null) ny = -ny
      const nl = Math.hypot(nx, ny, nz) || 1
      nx /= nl; ny /= nl; nz /= nl
      if (doubleSided && facing > 0) { nx = -nx; ny = -ny; nz = -nz }
      const u = UV[t * 6] * b0 + UV[t * 6 + 2] * b1 + UV[t * 6 + 4] * b2
      const v = UV[t * 6 + 1] * b0 + UV[t * 6 + 3] * b1 + UV[t * 6 + 5] * b2

      // ---- 视线
      let vdx = ctx.eye[0] - wx, vdy = ctx.eye[1] - wy, vdz = ctx.eye[2] - wz
      const vlen = Math.hypot(vdx, vdy, vdz) || 1
      vdx /= vlen; vdy /= vlen; vdz /= vlen

      // ---- 程序化纹理
      let alb: [number, number, number] = [mat.albedo[0], mat.albedo[1], mat.albedo[2]]
      if (mat.pattern === 'goods') {
        const gc = goodsColor(u, v, mat.grain ?? 0.18)
        const k = patternScale('goods', u, v, mat.grain ?? 0.18)
        alb = [gc[0] * k, gc[1] * k, gc[2] * k]
      } else if (mat.pattern && mat.pattern !== 'none') {
        const k = patternScale(mat.pattern, u, v, mat.grain ?? 0.5)
        alb = [alb[0] * k, alb[1] * k, alb[2] * k]
      }
      // ---- 贴花（招牌文字）：墨色要同时压住自发光，否则发光面板上根本看不出字
      let inkCover = 0
      if (mat.decal) {
        const bx = flat.BOX[t * 4], by = flat.BOX[t * 4 + 1], bw = flat.BOX[t * 4 + 2], bh = flat.BOX[t * 4 + 3]
        const dec: Decal = mat.decal
        const blocks: { text: string; height: number; at?: [number, number]; ink: [number, number, number]; tracking?: number }[] =
          dec.blocks && dec.blocks.length > 0
            ? dec.blocks
            : [{ text: dec.text, height: dec.height, at: dec.at, ink: dec.ink, tracking: dec.tracking }]
        for (const blk of blocks) {
          const cov = sampleStrokes(blk.text, blk.height, blk.tracking ?? 0.12, u - bx, v - by, blk.at?.[0] ?? 0.5, blk.at?.[1] ?? 0.5, bw, bh, 0.2, emPerPx)
              if (cov > 0) {
            inkCover = Math.max(inkCover, cov)
            alb = [
              alb[0] * (1 - cov) + blk.ink[0] * cov,
              alb[1] * (1 - cov) + blk.ink[1] * cov,
              alb[2] * (1 - cov) + blk.ink[2] * cov
            ]
          }
        }
      }

      // ---- 光照拆成两桶：直接光进 lr（本像素最终色），间接光进 ir（等 AO 出来再乘）。
      // 这是「室内有没有层次」的关键：环境光与一次弹射能被角落压暗，而主光不会。
      const emisK = 1 - inkCover * 0.985
      let lr = mat.emis[0] * emisK, lg = mat.emis[1] * emisK, lb = mat.emis[2] * emisK
      let ir = 0, ig = 0, ib = 0

      const hemi = ny * 0.5 + 0.5
      const ambR = (cfg.ambSky.horizon[0] + (cfg.ambSky.zenith[0] - cfg.ambSky.horizon[0]) * hemi) * cfg.ambientScale
      const ambG = (cfg.ambSky.horizon[1] + (cfg.ambSky.zenith[1] - cfg.ambSky.horizon[1]) * hemi) * cfg.ambientScale
      const ambB = (cfg.ambSky.horizon[2] + (cfg.ambSky.zenith[2] - cfg.ambSky.horizon[2]) * hemi) * cfg.ambientScale
      ir += alb[0] * ambR
      ig += alb[1] * ambG
      ib += alb[2] * ambB

      // 一次弹射：自发光面片 → 周边表面（店内货架被灯箱照亮就靠这一项）
      for (let vi = 0; vi < cfg.vpls.length; vi++) {
        const v = cfg.vpls[vi]
        const dx = v.p[0] - wx, dy = v.p[1] - wy, dz = v.p[2] - wz
        const d2 = dx * dx + dy * dy + dz * dz
        if (d2 > 900) continue
        const d = Math.sqrt(d2) || 1
        const ndl2 = -(dx * v.n[0] + dy * v.n[1] + dz * v.n[2]) / d
        if (ndl2 <= 0) continue
        const ndv = (nx * dx + ny * dy + nz * dz) / d
        if (ndv <= 0) continue
        const att = ndl2 * ndv / (1 + d2 * 1.8)
        if (att < 1e-4) continue
        ir += alb[0] * v.c[0] * att
        ig += alb[1] * v.c[1] * att
        ib += alb[2] * v.c[2] * att
      }

      // 主光（带阴影）
      const ndl = Math.max(0, nx * cfg.keyDir[0] + ny * cfg.keyDir[1] + nz * cfg.keyDir[2])
      if (ndl > 0) {
        let sh = 1
        if (cfg.shadow) {
          const lx = wx * cfg.lightBasisR[0] + wy * cfg.lightBasisR[1] + wz * cfg.lightBasisR[2]
          const ly = wx * cfg.lightBasisU[0] + wy * cfg.lightBasisU[1] + wz * cfg.lightBasisU[2]
          const lz = wx * cfg.keyDir[0] + wy * cfg.keyDir[1] + wz * cfg.keyDir[2] - cfg.sMinZ
          const su = (lx - cfg.sMinX) * cfg.shScaleX
          const sv = (ly - cfg.sMinY) * cfg.shScaleY
          sh = shadowAt(cfg.shadow, cfg.shadowRes, su, sv, lz - 0.02)
        }
        if (sh > 0) {
          lr += alb[0] * cfg.keyColor[0] * ndl * sh
          lg += alb[1] * cfg.keyColor[1] * ndl * sh
          lb += alb[2] * cfg.keyColor[2] * ndl * sh
          if (mat.rough < 0.6 && inkCover < 0.2) {
            const hx = cfg.keyDir[0] + vdx, hy = cfg.keyDir[1] + vdy, hz = cfg.keyDir[2] + vdz
            const hl = Math.hypot(hx, hy, hz) || 1
            const ndh = Math.max(0, (nx * hx + ny * hy + nz * hz) / hl)
            const shin = Math.max(2, 2 / Math.pow(Math.max(mat.rough, 0.03), 4) - 2)
            const spec = Math.pow(ndh, shin) * (1 - mat.rough) * 0.9 * sh
            lr += cfg.keyColor[0] * spec * (mat.metal > 0.5 ? alb[0] * 2 : 1)
            lg += cfg.keyColor[1] * spec * (mat.metal > 0.5 ? alb[1] * 2 : 1)
            lb += cfg.keyColor[2] * spec * (mat.metal > 0.5 ? alb[2] * 2 : 1)
          }
        }
      }
      const ndf = Math.max(0, nx * cfg.fillDir[0] + ny * cfg.fillDir[1] + nz * cfg.fillDir[2])
      if (ndf > 0) {
        lr += alb[0] * cfg.fillColor[0] * ndf
        lg += alb[1] * cfg.fillColor[1] * ndf
        lb += alb[2] * cfg.fillColor[2] * ndf
      }
      for (let li = 0; li < cfg.points.length; li++) {
        const pl = cfg.points[li]
        let dx = pl.p[0] - wx, dy = pl.p[1] - wy, dz = pl.p[2] - wz
        const d2 = dx * dx + dy * dy + dz * dz
        if (d2 > pl.r * pl.r * 16) continue
        const d = Math.sqrt(d2) || 1
        dx /= d; dy /= d; dz /= d
        const ndp = nx * dx + ny * dy + nz * dz
        if (ndp <= 0) continue
        let att = 1 / (1 + d2 * 1.15)
        const edge = 1 - Math.min(1, Math.max(0, (d - pl.r) / (pl.r * 2)))
        att *= edge * edge
        if (att <= 0.0005) continue
        const k = ndp * att
        lr += alb[0] * pl.c[0] * k
        lg += alb[1] * pl.c[1] * k
        lb += alb[2] * pl.c[2] * k
        if (mat.rough < 0.35 || mat.refl > 0.1) {
          const hx = dx + vdx, hy = dy + vdy, hz = dz + vdz
          const hl = Math.hypot(hx, hy, hz) || 1
          const ndh = Math.max(0, (nx * hx + ny * hy + nz * hz) / hl)
          // 湿面用更低的指数换更宽的光带——「湿」在夜里最先看到的是这条带，不是镜面
          const wetSpec = mat.refl > 0.1
          const expo = wetSpec ? 12 : 60
          const gain = wetSpec ? 1.6 : 0.6
          // 封顶：湿面高光在近距离会因 att 爆掉，不封顶就只能靠碰运气选灯距
          const spec = Math.min(wetSpec ? 0.55 : 2.0, Math.pow(ndh, expo) * (1 - mat.rough) * att * gain)
          lr += pl.c[0] * spec; lg += pl.c[1] * spec; lb += pl.c[2] * spec
        }
      }

      // ---- 玻璃：折射位移（厚度）+ 吸收 + 菲涅尔环境反射
      // 采样的是「玻璃之前的不透明通道快照」，不是当前缓冲：否则同一条窗里的第二片会二次折射。
      if (isGlass) {
        // v 已经是「表面 → 眼睛」，n·v 直接就是入射余弦；这里再取负会把正面算成掠射（fres→0.86），
        // 整片玻璃变镜子并带出一个假宽高光 —— 之前那层粉白雾就是这个符号错误。
        const cosi = Math.max(0.03, Math.abs(nx * vdx + ny * vdy + nz * vdz))
        const fres = 0.04 + 0.96 * Math.pow(1 - cosi, 5)
        const thick = mat.thickness ?? 0.012
        const eta = 1 / 1.48
        const cosr = Math.sqrt(Math.max(0, 1 - eta * eta * (1 - cosi * cosi)))
        // 内部行进方向
        const tix = -vdx * eta + nx * (eta * cosi - cosr)
        const tiy = -vdy * eta + ny * (eta * cosi - cosr)
        const tiz = -vdz * eta + nz * (eta * cosi - cosr)
        const along = Math.max(1e-3, tix * nx + tiy * ny + tiz * nz)
        let sxr = tix - nx * along, syr = tiy - ny * along, szr = tiz - nz * along
        const sl = Math.hypot(sxr, syr, szr) || 1
        sxr /= sl; syr /= sl; szr /= sl
        // 侧向位移 = 厚度 × tan(折射角)
        const tanr = Math.min(4, Math.hypot(sxr, syr, szr) / along)
        const disp = thick * tanr
        const mPerPxX = (2 * z * ctx.tanX) / W
        const mPerPxY = (2 * z * ctx.tanY) / H
        const ox = (sxr * disp) / Math.max(1e-4, mPerPxX) * 0.6
        const oy = -(syr * disp) / Math.max(1e-4, mPerPxY) * 0.6
        const bgBuf = cfg.bg ?? hdr
        const bg = sampleBilinear(bgBuf, W, H, px + ox, py + oy)
        // 吸收：12mm 玻璃近乎无色，但陡角路径变长会略偏青，这就是「有厚度」的可读证据
        const path = thick / Math.max(0.12, cosr) * 3.2
        const ab = Math.exp(-path)
        const ar2 = Math.exp(-path * 1.06)
        const ag2 = Math.exp(-path * 1.0)
        const ab2 = Math.exp(-path * 0.94)
        // 环境反射：反射视线方向去采天空梯度（玻璃在夜里主要映出街对面与天光）
        const rdx = vdx - 2 * (vdx * nx + vdy * ny + vdz * nz) * nx
        const rdy = vdy - 2 * (vdx * nx + vdy * ny + vdz * nz) * ny
        const rdz = vdz - 2 * (vdx * nx + vdy * ny + vdz * nz) * nz
        const skyT = Math.min(1, Math.max(0, rdy * 1.6 + 0.15))
        const er = cfg.ambSky.horizon[0] + (cfg.ambSky.zenith[0] - cfg.ambSky.horizon[0]) * skyT
        const eg = cfg.ambSky.horizon[1] + (cfg.ambSky.zenith[1] - cfg.ambSky.horizon[1]) * skyT
        const eb = cfg.ambSky.horizon[2] + (cfg.ambSky.zenith[2] - cfg.ambSky.horizon[2]) * skyT
        const envBoost = 3.2
        // 高光：玻璃表面只有很细的一条灯带反射
        const spc = Math.pow(Math.max(0, 1 - cosi), 8) * 0.25
        // 注意：这里不能再加「lr × 系数」那种常量项。上一版加了 lr*0.05，
        // 而门口灯离玻璃只有 1 米、lr 到 5，于是整片玻璃被 0.25 抬成一片奶白——雾化的真凶。
        const glassR = bg[0] * ar2 * (1 - fres) + (er * envBoost + spc * cfg.keyColor[0]) * fres
        const glassG = bg[1] * ag2 * (1 - fres) + (eg * envBoost + spc * cfg.keyColor[1]) * fres
        const glassB = bg[2] * ab2 * (1 - fres) + (eb * envBoost + spc * cfg.keyColor[2]) * fres
        hdr[pi * 3] = glassR * ab
        hdr[pi * 3 + 1] = glassG * ab
        hdr[pi * 3 + 2] = glassB * ab
        ind[pi * 3] = 0
        ind[pi * 3 + 1] = 0
        ind[pi * 3 + 2] = 0
        hit[pi] = 1
        continue
      }

      // ---- 湿地面反射：水洼掩码 + 竖向拉长 + 波纹扰动 + Schlick 菲涅尔
      if (ctx.refl && mat.refl > 0.01 && cfg.mirrorY === null) {
        const cosv = Math.max(0.02, Math.abs(ny))
        const F = 0.02 + 0.98 * Math.pow(1 - cosv, 5)
        // 大尺度噪声决定「哪里有水洼」，小尺度决定水面被风搅乱的程度
        const pud = smoothstep(0.40, 0.60, fbm2(wx * 0.38, wz * 0.38))
        const ripple = (1 - pud) * 0.6
        const wet = 0.30 + 0.70 * pud
        const wgt = Math.min(0.96, (mat.refl * ctx.reflStrength * wet * (0.36 + 0.64 * F)) * 1.35)
        const spanPx = Math.min(30, 2.0 + vlen * 0.8) * reflScaleY
        const jitter = Math.sin(wx * 8.3 + wz * 3.7) * 0.6 + Math.sin(wx * 2.9 - wz * 6.1) * 0.4
        const rbuf = ctx.reflBlur ?? ctx.refl.hdr
        let rr = 0, rg = 0, rb = 0, wsum = 0
        for (let k = -2; k <= 2; k++) {
          const sy2 = py * reflScaleY + jitter * ripple * 5 * reflScaleY + k * spanPx * 0.5
          const c = sampleBilinear(rbuf, ctx.refl.width, ctx.refl.height, px * reflScaleX, sy2)
          const wk = 1 - Math.abs(k) * 0.16
          rr += c[0] * wk; rg += c[1] * wk; rb += c[2] * wk; wsum += wk
        }
        rr /= wsum; rg /= wsum; rb /= wsum
        const gain = 1.45
        rr *= gain; rg *= gain; rb *= gain
        lr = lr * (1 - wgt) + rr * wgt
        lg = lg * (1 - wgt) + rg * wgt
        lb = lb * (1 - wgt) + rb * wgt
        ir = ig = ib = 0
      }

      // ---- 雾
      if (cfg.fogDensity > 0) {
        const f = 1 - Math.exp(-vlen * cfg.fogDensity)
        lr = lr * (1 - f) + cfg.fogColor[0] * f
        lg = lg * (1 - f) + cfg.fogColor[1] * f
        lb = lb * (1 - f) + cfg.fogColor[2] * f
      }

      depth[pi] = z
      hdr[pi * 3] = lr
      hdr[pi * 3 + 1] = lg
      hdr[pi * 3 + 2] = lb
      ind[pi * 3] = ir
      ind[pi * 3 + 1] = ig
      ind[pi * 3 + 2] = ib
      nrm[pi * 3] = nx
      nrm[pi * 3 + 1] = ny
      nrm[pi * 3 + 2] = nz
      hit[pi] = 1
      matId[pi] = mi
    }
  }
}

function shadowAt(buf: Float32Array, res: number, u: number, v: number, z: number): number {
  const x = Math.round(u), y = Math.round(v)
  if (x < 1 || y < 1 || x >= res - 1 || y >= res - 1) return 1
  let lit = 0
  let total = 0
  for (let dy = -1; dy <= 1; dy++) {
    for (let dx = -1; dx <= 1; dx++) {
      const i = (y + dy) * res + (x + dx)
      const d = buf[i]
      total++
      if (!Number.isFinite(d) || z <= d + 0.02) lit++
    }
  }
  return total ? lit / total : 1
}

function sampleBilinear(buf: Float32Array, w: number, h: number, x: number, y: number): [number, number, number] {
  const x0 = Math.max(0, Math.min(w - 1, Math.floor(x)))
  const y0 = Math.max(0, Math.min(h - 1, Math.floor(y)))
  const x1 = Math.min(w - 1, x0 + 1)
  const y1 = Math.min(h - 1, y0 + 1)
  const fx = x - x0, fy = y - y0
  const out: [number, number, number] = [0, 0, 0]
  for (let c = 0; c < 3; c++) {
    const a = buf[(y0 * w + x0) * 3 + c], b = buf[(y0 * w + x1) * 3 + c]
    const cc = buf[(y1 * w + x0) * 3 + c], d = buf[(y1 * w + x1) * 3 + c]
    out[c] = (a * (1 - fx) + b * fx) * (1 - fy) + (cc * (1 - fx) + d * fx) * fy
  }
  return out
}

/** 竖直方向的模糊：湿地面反射是拉长的，不是各向同性的。 */
function blurVertical(buf: Float32Array, w: number, h: number, radius: number): Float32Array {
  const out = new Float32Array(buf.length)
  for (let x = 0; x < w; x++) {
    for (let y = 0; y < h; y++) {
      let r = 0, g = 0, b = 0, n = 0
      for (let k = -radius; k <= radius; k++) {
        const yy = Math.min(h - 1, Math.max(0, y + k))
        const i = (yy * w + x) * 3
        r += buf[i]; g += buf[i + 1]; b += buf[i + 2]; n++
      }
      const o = (y * w + x) * 3
      out[o] = r / n; out[o + 1] = g / n; out[o + 2] = b / n
    }
  }
  return out
}

/** 对数平均亮度解曝光：把场景压到目标中位亮度，并夹在预设区间内。 */
function solveExposure(raster: Raster, mats: MatResolved[], L: SolvedLighting): { exposure: number; meanLuma: number } {
  let sum = 0
  let n = 0
  for (let i = 0; i < raster.hit.length; i += 3) {
    if (!raster.hit[i]) continue
    const r = raster.hdr[i * 3], g = raster.hdr[i * 3 + 1], b = raster.hdr[i * 3 + 2]
    const l = 0.2126 * r + 0.7152 * g + 0.0722 * b
    sum += Math.log(Math.max(l, 1e-4))
    n++
  }
  const geo = Math.exp(sum / Math.max(1, n))
  const target = L.exposureTarget
  const want = target / Math.max(geo, 1e-4)
  const clampMin = L.preset.exposure.min
  const clampMax = L.preset.exposure.max
  const exposure = Math.min(clampMax, Math.max(clampMin, want))
  void mats
  return { exposure, meanLuma: geo }
}

function makeBloom(raster: Raster, w: number, h: number, exposure: number): Float32Array {
  const small = Math.max(2, Math.floor(w / 4))
  const smallH = Math.max(2, Math.floor(h / 4))
  const buf = new Float32Array(small * smallH * 3)
  for (let y = 0; y < smallH; y++) {
    for (let x = 0; x < small; x++) {
      let r = 0, g = 0, b = 0
      for (let dy = 0; dy < 4; dy++) {
        for (let dx = 0; dx < 4; dx++) {
          const sx = Math.min(w - 1, x * 4 + dx)
          const sy = Math.min(h - 1, y * 4 + dy)
          const i = (sy * w + sx) * 3
          r += raster.hdr[i]; g += raster.hdr[i + 1]; b += raster.hdr[i + 2]
        }
      }
      const i = (y * small + x) * 3
      buf[i] = Math.max(0, r / 16 - 1.2) * exposure
      buf[i + 1] = Math.max(0, g / 16 - 1.2) * exposure
      buf[i + 2] = Math.max(0, b / 16 - 1.2) * exposure
    }
  }
  const blurred = blurVertical(buf, small, smallH, 3)
  const blurred2 = blurVertical(blurred, small, smallH, 3)
  const out = new Float32Array(w * h * 3)
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const sx = Math.min(small - 1, Math.floor(x / 4))
      const sy = Math.min(smallH - 1, Math.floor(y / 4))
      const i = (sy * small + sx) * 3
      const o = (y * w + x) * 3
      out[o] = blurred2[i] * 0.55
      out[o + 1] = blurred2[i + 1] * 0.55
      out[o + 2] = blurred2[i + 2] * 0.55
    }
  }
  return out
}

function addGlow(out: Uint8ClampedArray, w: number, h: number, p: Vec3, cam: Camera, color: Vec3, strength: number): void {
  const fwd = normalize(sub(cam.target, cam.eye))
  const right = normalize(cross(fwd, [0, 1, 0]))
  const up = cross(right, fwd)
  const vx = p[0] - cam.eye[0], vy = p[1] - cam.eye[1], vz = p[2] - cam.eye[2]
  const cz = vx * fwd[0] + vy * fwd[1] + vz * fwd[2]
  if (cz < 0.2) return
  const tanX = Math.tan((cam.fovX * Math.PI) / 360)
  const tanY = tanX / (w / h)
  const cx = vx * right[0] + vy * right[1] + vz * right[2]
  const cy = vx * up[0] + vy * up[1] + vz * up[2]
  const sx = (cx / (cz * tanX) * 0.5 + 0.5) * w
  const sy = (0.5 - (cy / (cz * tanY)) * 0.5) * h
  const rpx = Math.max(6, (0.35 / (cz * tanY)) * 0.5 * h)
  const R = Math.ceil(rpx * 3)
  const cx0 = Math.max(0, Math.floor(sx - R)), cx1 = Math.min(w - 1, Math.ceil(sx + R))
  const cy0 = Math.max(0, Math.floor(sy - R)), cy1 = Math.min(h - 1, Math.ceil(sy + R))
  const col: Vec3 = [Math.min(1, color[0]), Math.min(1, color[1]), Math.min(1, color[2])]
  for (let y = cy0; y <= cy1; y++) {
    for (let x = cx0; x <= cx1; x++) {
      const d = Math.hypot(x - sx, y - sy) / rpx
      if (d > 3) continue
      const f = Math.exp(-d * d * 1.1) * 0.5 * strength
      const i = (y * w + x) * 4
      out[i] = out[i] + col[0] * f * 255
      out[i + 1] = out[i + 1] + col[1] * f * 255
      out[i + 2] = out[i + 2] + col[2] * f * 255
    }
  }
}

/**
 * 一次弹射点光源（instant radiosity 的粗版）：把自发光面片按面积采成少量 VPL。
 *
 * 为什么需要它：只有「环境光 + 直接光」时，室内是一块均匀的灰——灯箱旁边和房间角落一样亮。
 * 有了自发光面片作为光源，货架正面、柜台顶部、玻璃内侧才有方向性的亮度梯度。
 * 只做一次弹射、不投影（VPL 的遮蔽由 AO 近似承担），是为了让单帧仍在秒级。
 */
function buildVPLs(flat: Flat, mats: MatResolved[], maxCount: number): { p: Vec3; n: Vec3; c: Vec3 }[] {
  const cand: { area: number; p: Vec3; n: Vec3; c: Vec3 }[] = []
  const triCount = flat.tri
  for (let t = 0; t < triCount; t++) {
    const m = mats[flat.MAT[t]]
    if (!m || (m.emis[0] + m.emis[1] + m.emis[2]) <= 0.02) continue
    const i0 = t * 9
    const ax = flat.P[i0], ay = flat.P[i0 + 1], az = flat.P[i0 + 2]
    const bx = flat.P[i0 + 3], by = flat.P[i0 + 4], bz = flat.P[i0 + 5]
    const cx = flat.P[i0 + 6], cy = flat.P[i0 + 7], cz = flat.P[i0 + 8]
    const e1x = bx - ax, e1y = by - ay, e1z = bz - az
    const e2x = cx - ax, e2y = cy - ay, e2z = cz - az
    const nx = e1y * e2z - e1z * e2y
    const ny = e1z * e2x - e1x * e2z
    const nz = e1x * e2y - e1y * e2x
    const len = Math.hypot(nx, ny, nz)
    if (len < 1e-9) continue
    const area = len / 2
    if (area < 1e-4) continue
    cand.push({
      area,
      p: [(ax + bx + cx) / 3, (ay + by + cy) / 3, (az + bz + cz) / 3],
      n: [nx / len, ny / len, nz / len],
      c: [m.emis[0], m.emis[1], m.emis[2]]
    })
  }
  if (cand.length === 0) return []
  const total = cand.reduce((s, c) => s + c.area, 0)
  // 按面积从大到小取，再用面积占比定强度；同面积时按几何顺序，保证确定性
  cand.sort((a, b) => b.area - a.area)
  const take = Math.min(maxCount, cand.length)
  const out: { p: Vec3; n: Vec3; c: Vec3 }[] = []
  for (let i = 0; i < take; i++) {
    const c = cand[Math.floor((i + 0.5) * (cand.length / take))]
    const w = (c.area / total) * Math.PI * 1.35
    out.push({ p: c.p, n: c.n, c: [c.c[0] * w, c.c[1] * w, c.c[2] * w] })
  }
  return out
}

/**
 * 屏幕空间环境光遮蔽：用已完成的深度 + 法线图，在半球里撒 8 个样本点，
 * 逐个投影回屏幕比对深度。命中即遮挡。
 *
 * 它的作用不是「让画面变脏」，而是让凹角、物体接触面、货架与墙之间压暗——
 * 没有这一项，软件光栅出来的室内永远是平的。
 */
function computeAO(r: Raster, fwd: Vec3, right: Vec3, up: Vec3, eye: Vec3, tanX: number, tanY: number): Float32Array {
  const W = r.width, H = r.height
  const out = new Float32Array(W * H).fill(1)
  const K = 8
  const RADIUS = 0.55
  const BIAS = 0.035
  const STRENGTH = 0.9
  // 半球方向（余弦加权近似）：固定表 + 每像素旋转，避免条带
  const hemi: [number, number, number][] = []
  for (let i = 0; i < K; i++) {
    const phi = i * 2.399963229728653
    const cz = Math.sqrt((i + 0.5) / K)
    const sz = Math.sqrt(Math.max(0, 1 - cz * cz))
    hemi.push([Math.cos(phi) * sz, Math.sin(phi) * sz, cz])
  }
  for (let y = 1; y < H - 1; y += 1) {
    for (let x = 1; x < W - 1; x += 1) {
      const pi = y * W + x
      if (!r.hit[pi]) continue
      const z = r.depth[pi]
      if (!Number.isFinite(z)) continue
      const ndcX = ((x + 0.5) / W) * 2 - 1
      const ndcY = 1 - ((y + 0.5) / H) * 2
      const px = eye[0] + right[0] * ndcX * z * tanX + up[0] * ndcY * z * tanY + fwd[0] * z
      const py = eye[1] + right[1] * ndcX * z * tanX + up[1] * ndcY * z * tanY + fwd[1] * z
      const pz = eye[2] + right[2] * ndcX * z * tanX + up[2] * ndcY * z * tanY + fwd[2] * z
      let nx = r.nrm[pi * 3], ny = r.nrm[pi * 3 + 1], nz = r.nrm[pi * 3 + 2]
      const nl = Math.hypot(nx, ny, nz) || 1
      nx /= nl; ny /= nl; nz /= nl
      // 以法线为轴建正交基
      let tx = 0, ty = 0, tz = 0
      if (Math.abs(ny) < 0.9) { tx = -nz; ty = 0; tz = nx } else { tx = 1; ty = 0; tz = 0 }
      const tl = Math.hypot(tx, ty, tz) || 1
      tx /= tl; ty /= tl; tz /= tl
      const bx = ny * tz - nz * ty, by = nz * tx - nx * tz, bz = nx * ty - ny * tx
      const rot = ((x * 7 + y * 13) % 17) / 17 * Math.PI * 2
      const ca = Math.cos(rot), sa = Math.sin(rot)
      let occ = 0
      for (let i = 0; i < K; i++) {
        const h0 = hemi[i]
        const lx = h0[0] * ca - h0[1] * sa
        const ly = h0[0] * sa + h0[1] * ca
        const lz = h0[2]
        const dx = tx * lx + bx * ly + nx * lz
        const dy = ty * lx + by * ly + ny * lz
        const dz = tz * lx + bz * ly + nz * lz
        const sx3 = px + dx * RADIUS, sy3 = py + dy * RADIUS, sz3 = pz + dz * RADIUS
        const vx = sx3 - eye[0], vy = sy3 - eye[1], vz = sz3 - eye[2]
        const cz2 = vx * fwd[0] + vy * fwd[1] + vz * fwd[2]
        if (cz2 < 0.1) continue
        const cx2 = vx * right[0] + vy * right[1] + vz * right[2]
        const cy2 = vx * up[0] + vy * up[1] + vz * up[2]
        const spx = Math.round((cx2 / (cz2 * tanX) * 0.5 + 0.5) * W)
        const spy = Math.round((0.5 - (cy2 / (cz2 * tanY)) * 0.5) * H)
        if (spx < 0 || spy < 0 || spx >= W || spy >= H) continue
        const sd = r.depth[spy * W + spx]
        if (Number.isFinite(sd) && sd < cz2 - BIAS) occ++
      }
      out[pi] = 1 - STRENGTH * (occ / K)
    }
  }
  return out
}
