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
import { sampleText } from './font.ts'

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

  constructor(w: number, h: number) {
    this.width = w
    this.height = h
    this.hdr = new Float32Array(w * h * 3)
    this.depth = new Float32Array(w * h).fill(Infinity)
    this.matId = new Int16Array(w * h).fill(-1)
    this.hit = new Uint8Array(w * h)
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
      const c = pp.interior.color
      const scale = pp.interior.intensity * L.interiorScale
      points.push({ p: pl.p, c: [c[0] * scale, c[1] * scale, c[2] * scale], i: 1, r: 9, role: pl.role })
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
      drawTri(ctxRefl, flat, t, { keyDir: [keyDir[0], -keyDir[1], keyDir[2]], keyColor, fillDir, fillColor, points, shadow: null, shadowRes, shScaleX, shScaleY, sMinX, sMinY, sMinZ, lightBasisR, lightBasisU, fogColor: pp.fog.color, fogDensity: pp.fog.density, mirrorY: groundY, ambSky: pp.sky, ambientScale: 0.55, emissive: true })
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
    drawTri(ctx, flat, t, { keyDir, keyColor, fillDir, fillColor, points, shadow, shadowRes, shScaleX, shScaleY, sMinX, sMinY, sMinZ, lightBasisR, lightBasisU, fogColor: pp.fog.color, fogDensity: pp.fog.density, mirrorY: null, ambSky: pp.sky, ambientScale: pp.ambient, emissive: true })
    drawnRef.count++
  }

  // ---- 透明通道：按深度从远到近
  glass.sort((a, c) => triDepth(flat, c, cam.eye) - triDepth(flat, a, cam.eye))
  for (const t of glass) {
    drawTri(ctx, flat, t, { keyDir, keyColor, fillDir, fillColor, points, shadow, shadowRes, shScaleX, shScaleY, sMinX, sMinY, sMinZ, lightBasisR, lightBasisU, fogColor: pp.fog.color, fogDensity: pp.fog.density, mirrorY: null, ambSky: pp.sky, ambientScale: pp.ambient, emissive: true, glass: true })
    drawnRef.glass++
  }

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
    materials: mats.length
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

  const depth = raster.depth
  const hdr = raster.hdr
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
          const cov = sampleText(blk.text, blk.height, blk.tracking ?? 0.12, u - bx, v - by, blk.at?.[0] ?? 0.5, blk.at?.[1] ?? 0.5, bw, bh)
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

      // ---- 光照
      const emisK = 1 - inkCover * 0.94
      let lr = mat.emis[0] * emisK, lg = mat.emis[1] * emisK, lb = mat.emis[2] * emisK

      // 半球环境光
      const hemi = ny * 0.5 + 0.5
      const ambR = (cfg.ambSky.horizon[0] + (cfg.ambSky.zenith[0] - cfg.ambSky.horizon[0]) * hemi) * cfg.ambientScale
      const ambG = (cfg.ambSky.horizon[1] + (cfg.ambSky.zenith[1] - cfg.ambSky.horizon[1]) * hemi) * cfg.ambientScale
      const ambB = (cfg.ambSky.horizon[2] + (cfg.ambSky.zenith[2] - cfg.ambSky.horizon[2]) * hemi) * cfg.ambientScale
      lr += alb[0] * ambR
      lg += alb[1] * ambG
      lb += alb[2] * ambB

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
          // Blinn 高光
          if (mat.rough < 0.6) {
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
      // 补光（无阴影）
      const ndf = Math.max(0, nx * cfg.fillDir[0] + ny * cfg.fillDir[1] + nz * cfg.fillDir[2])
      if (ndf > 0) {
        lr += alb[0] * cfg.fillColor[0] * ndf
        lg += alb[1] * cfg.fillColor[1] * ndf
        lb += alb[2] * cfg.fillColor[2] * ndf
      }
      // 点光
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
        if (mat.rough < 0.35) {
          const hx = dx + vdx, hy = dy + vdy, hz = dz + vdz
          const hl = Math.hypot(hx, hy, hz) || 1
          const ndh = Math.max(0, (nx * hx + ny * hy + nz * hz) / hl)
          const spec = Math.pow(ndh, 60) * (1 - mat.rough) * att * 0.6
          lr += pl.c[0] * spec; lg += pl.c[1] * spec; lb += pl.c[2] * spec
        }
      }

      // ---- 玻璃：折射近似 = 背景按透射率混合 + 菲涅尔 + 高光
      if (isGlass) {
        const cosv = Math.abs(nx * vdx + ny * vdy + nz * vdz)
        const fres = 0.04 + 0.96 * Math.pow(1 - cosv, 5)
        // 表面项只有环境反射与高光；漫反射那一份不该盖在透过去的室内上
        const surf = mat.emis[0] > 0 ? 1 : 0.5
        const surfR = alb[0] * ambR * 1.6 * surf + lr * 0.12
        const surfG = alb[1] * ambG * 1.6 * surf + lg * 0.12
        const surfB = alb[2] * ambB * 1.6 * surf + lb * 0.12
        const tx = Math.min(0.4, (mat.transmission ?? 0.1) * 0.45 + fres * 0.45)
        const dr = hdr[pi * 3], dg = hdr[pi * 3 + 1], db = hdr[pi * 3 + 2]
        const glassR = dr * (1 - tx) + surfR * tx
        const glassG = dg * (1 - tx) + surfG * tx
        const glassB = db * (1 - tx) + surfB * tx
        hdr[pi * 3] = glassR
        hdr[pi * 3 + 1] = glassG
        hdr[pi * 3 + 2] = glassB
        hit[pi] = 1
        continue
      }

      // ---- 地面反射合成
      if (ctx.refl && mat.refl > 0.01 && cfg.mirrorY === null) {
        const cosv = Math.abs(ny)
        const fres = 0.04 + 0.96 * Math.pow(1 - Math.min(1, cosv), 5)
        const wet = 0.55 + 0.45 * (0.5 + 0.5 * Math.sin(wx * 1.7 + wz * 2.3) * Math.sin(wz * 0.9 - wx * 0.4))
        const w = Math.min(0.94, mat.refl * ctx.reflStrength * (0.45 + 0.55 * fres) * wet)
        const rx = px * reflScaleX
        const ry = py * reflScaleY
        const rc = sampleBilinear(ctx.reflBlur ?? ctx.refl.hdr, ctx.refl.width, ctx.refl.height, rx, ry)
        lr = lr * (1 - w) + rc[0] * w
        lg = lg * (1 - w) + rc[1] * w
        lb = lb * (1 - w) + rc[2] * w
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
