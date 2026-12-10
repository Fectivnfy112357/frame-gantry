/**
 * WebGL 渲染路径的**数据面**：把 RenderInput（PlacedSolid[] / Camera / SolvedLighting）
 * 压成一份可 JSON 传输的场景包，交给浏览器侧的 three 渲染器。
 *
 * 这里不 import three、不开浏览器：只做「契约对象 → 扁平顶点 + 光 + 材质」的翻译。
 * 几何仍是 mesh.ts 的三角汤（p / n / uv / tri / mat / double），solid/mesh 与
 * solid/assembly 的契约一个字都不改——换掉的只有 render/engine.ts 那一层的执行。
 *
 * 顶点按三角形展开（非索引），与软件光栅的 flatten() 同口径：同样的三角形、同样的法线、
 * 同样的 UV，因此两条路径的画面差异只可能来自光照/材质/采样，不来自几何。
 */
import type { PlacedSolid } from '../assembly/scene.ts'
import type { Material } from '../look/materials.ts'
import { MATERIALS } from '../look/materials.ts'
import type { SolvedLighting } from '../look/lighting.ts'
import type { Vec3 } from '../mesh/mesh.ts'
import type { RenderInput } from './engine.ts'

export interface WebGLMaterialDoc {
  name: string
  /** 线性反照率（three 的 working color space，不再做 sRGB 解码） */
  albedo: [number, number, number]
  rough: number
  metal: number
  /** 已按 signBoost / interiorScale 缩放的自发光 */
  emissive: [number, number, number]
  /** 0 = 不透明；>0 走透明混合（three 没有薄片透射的等价物） */
  transmission: number
  /** 自发光泄漏强度，仅记录（three 不做 VPL） */
  spill: number
}

export interface WebGLGroupDoc {
  material: number
  doubleSided: boolean
  /** 三角形展开的顶点缓冲，base64(Float32Array) */
  positions: string
  normals: string
  uvs: string
  triCount: number
}

export interface WebGLSceneDoc {
  width: number
  height: number
  camera: { eye: Vec3; target: Vec3; verticalFov: number; near: number; far: number }
  fog: { color: Vec3; density: number }
  sky: { zenith: Vec3; horizon: Vec3 }
  ambient: { sky: Vec3; ground: Vec3; intensity: number }
  /** dir = 从表面指向光源的方向（与 engine.ts 的 keyDir 同口径） */
  key: { dir: Vec3; color: Vec3; intensity: number; shadow: boolean; shadowRes: number }
  fill: { dir: Vec3; color: Vec3; intensity: number }
  points: { p: Vec3; color: Vec3; radius: number; intensity: number }[]
  groups: WebGLGroupDoc[]
  materials: WebGLMaterialDoc[]
  exposure: { target: number; min: number; max: number }
  bounds: { min: Vec3; max: Vec3 }
  triangles: number
}

/**
 * 光照单位换算：预设里的光强是按 software 光栅的非归一化着色（albedo × 光 × N·L）标的，
 * 而 three 的 MeshStandardMaterial 走 Lambert BRDF，漫反射项自带 1/π。
 * 不补这个 π，同一组预设进 three 会整体暗 ~3 倍（实测探针中位 0.00784 vs 目标 0.048，
 * 曝光解算撞到预设上限 2.6 仍不到位）。这是一个与场景无关的常量换算，不是逐镜头调参。
 */
const LIGHT_GAIN = Math.PI

const normalize = (v: Vec3): Vec3 => {
  const l = Math.hypot(v[0], v[1], v[2]) || 1
  return [v[0] / l, v[1] / l, v[2] / l]
}

function dirFromAzEl(az: number, el: number): Vec3 {
  const a = (az * Math.PI) / 180
  const e = (el * Math.PI) / 180
  return normalize([Math.cos(e) * Math.sin(a), Math.sin(e), Math.cos(e) * Math.cos(a)])
}

function b64(f32: Float32Array): string {
  return Buffer.from(f32.buffer, f32.byteOffset, f32.byteLength).toString('base64')
}

interface Resolved {
  doc: WebGLMaterialDoc
  index: number
}

/**
 * 材质解析与 engine.ts 同一条规则：按 solids 出现顺序取 look，自发光按招牌/店内缩放。
 * 尚未实现的材质字段（pattern / decal / reflect / thickness）在这里**显式丢弃**，
 * 由调用方在 stats 或报告里如实说明，不假装已经支持。
 */
function resolveMaterials(input: RenderInput, lighting: SolvedLighting): Resolved[] {
  const signScale = lighting.signScale * lighting.preset.signBoost
  const out: Resolved[] = []
  const seen = new Set<string>()
  for (const s of input.solids) {
    if (seen.has(s.look)) continue
    seen.add(s.look)
    const base = { ...(MATERIALS[s.look] ?? MATERIALS['concrete.cold']), ...(input.materialsOverride?.[s.look] ?? {}) } as Material
    const isSign = s.look.startsWith('sign.')
    const isInterior = s.look.startsWith('interior.')
    const emisScale = isSign ? signScale : isInterior ? lighting.interiorScale : 1
    const e = base.emissive
    out.push({
      index: out.length,
      doc: {
        name: s.look,
        albedo: [base.albedo[0], base.albedo[1], base.albedo[2]],
        rough: base.rough,
        metal: base.metal,
        emissive: e ? [e[0] * emisScale, e[1] * emisScale, e[2] * emisScale] : [0, 0, 0],
        transmission: base.transmission ?? 0,
        spill: base.spill ?? 0
      }
    })
  }
  return out
}

function buildGroups(solids: PlacedSolid[], mats: Resolved[]): WebGLGroupDoc[] {
  const matIndex = new Map<string, number>()
  mats.forEach((m) => matIndex.set(m.doc.name, m.index))
  // 组键 = 材质 + 双面标记：mesh 的 double 是逐三角形的，不能提到材质级
  const groups = new Map<string, { material: number; doubleSided: boolean; p: number[]; n: number[]; uv: number[]; triCount: number }>()
  for (const s of solids) {
    const mi = matIndex.get(s.look) ?? -1
    const m = s.mesh
    for (let k = 0, t = 0; k < m.tri.length; k += 3, t++) {
      const dbl = m.double[t] ? 1 : 0
      const key = mi + '|' + dbl
      let g = groups.get(key)
      if (!g) {
        g = { material: mi, doubleSided: dbl === 1, p: [], n: [], uv: [], triCount: 0 }
        groups.set(key, g)
      }
      for (let c = 0; c < 3; c++) {
        const vi = m.tri[k + c] as number
        g.p.push(m.p[vi * 3] as number, m.p[vi * 3 + 1] as number, m.p[vi * 3 + 2] as number)
        g.n.push(m.n[vi * 3] as number, m.n[vi * 3 + 1] as number, m.n[vi * 3 + 2] as number)
        g.uv.push(m.uv[vi * 2] as number, m.uv[vi * 2 + 1] as number)
      }
      g.triCount++
    }
  }
  return [...groups.values()].map((g) => ({
    material: g.material,
    doubleSided: g.doubleSided,
    positions: b64(new Float32Array(g.p)),
    normals: b64(new Float32Array(g.n)),
    uvs: b64(new Float32Array(g.uv)),
    triCount: g.triCount
  }))
}

export function buildWebGLScene(input: RenderInput): WebGLSceneDoc {
  const cam = input.camera
  const L = input.lighting
  const pp = L.preset
  const mats = resolveMaterials(input, L)
  const groups = buildGroups(input.solids, mats)

  const min: Vec3 = [Infinity, Infinity, Infinity]
  const max: Vec3 = [-Infinity, -Infinity, -Infinity]
  for (const s of input.solids) {
    for (let a = 0; a < 3; a++) {
      const lo = s.bounds.min[a] as number
      const hi = s.bounds.max[a] as number
      if (lo < (min[a] as number)) min[a] = lo
      if (hi > (max[a] as number)) max[a] = hi
    }
  }

  const points: WebGLSceneDoc['points'] = []
  for (const pl of input.points ?? []) {
    const preset = pp.practicals.find((x) => x.at === (pl.role as 'street-lamp' | 'entrance'))
    if (pl.role === 'interior') {
      // 与 engine.ts 同一条：室内只留一盏很弱的近距离补光，层次交给灯箱
      const c = pp.interior.color
      const scale = pp.interior.intensity * L.interiorScale * 0.18
      points.push({ p: pl.p, color: [c[0] * scale * LIGHT_GAIN, c[1] * scale * LIGHT_GAIN, c[2] * scale * LIGHT_GAIN], radius: 3.2, intensity: 1 })
    } else if (preset) {
      points.push({
        p: pl.p,
        color: [preset.color[0] * preset.intensity * LIGHT_GAIN, preset.color[1] * preset.intensity * LIGHT_GAIN, preset.color[2] * preset.intensity * LIGHT_GAIN],
        radius: preset.radius,
        intensity: 1
      })
    }
  }

  const keyColor: Vec3 = [L.keyColor[0] * L.keyIntensity * LIGHT_GAIN, L.keyColor[1] * L.keyIntensity * LIGHT_GAIN, L.keyColor[2] * L.keyIntensity * LIGHT_GAIN]
  const fillColor: Vec3 = [
    pp.fill.color[0] * pp.fill.intensity * LIGHT_GAIN,
    pp.fill.color[1] * pp.fill.intensity * LIGHT_GAIN,
    pp.fill.color[2] * pp.fill.intensity * LIGHT_GAIN
  ]

  return {
    width: cam.width,
    height: cam.height,
    camera: { eye: cam.eye, target: cam.target, verticalFov: cam.verticalFov, near: cam.near, far: cam.far },
    fog: { color: pp.fog.color, density: pp.fog.density },
    sky: { zenith: pp.sky.zenith, horizon: pp.sky.horizon },
    ambient: { sky: pp.sky.zenith, ground: pp.sky.horizon, intensity: pp.ambient * LIGHT_GAIN },
    key: { dir: dirFromAzEl(L.keyAz, L.keyEl), color: keyColor, intensity: 1, shadow: pp.key.shadow, shadowRes: input.shadowRes ?? pp.key.shadowRes },
    fill: { dir: dirFromAzEl(pp.fill.az, pp.fill.el), color: fillColor, intensity: 1 },
    points,
    groups,
    materials: mats.map((m) => m.doc),
    exposure: { target: L.exposureTarget, min: pp.exposure.min, max: pp.exposure.max },
    bounds: { min, max },
    triangles: groups.reduce((n, g) => n + g.triCount, 0)
  }
}
