/**
 * 不变量诊断：每条判据都给「可执行的改法」，不是只说哪里不对。
 *
 * 七类：比例尺、穿模、悬空、法线一致、非流形/不闭合、曝光范围、贴图密度。
 * 判据只读装配结果与渲染统计，不读场景文档的意图——所以「作者以为对」不影响结论。
 */
import type { PlacedSolid, ResolvedScene } from '../assembly/scene.ts'
import type { Camera } from '../camera/frame.ts'
import type { RenderStats } from '../render/engine.ts'
import type { Bounds } from '../mesh/mesh.ts'
import { ERGONOMICS, human } from '../assembly/scale.ts'
import { MATERIALS } from '../look/materials.ts'
import { aabbOverlapVolume, faceNormal, meshStats, weld } from '../mesh/mesh.ts'
import { checkTargets } from '../render/quality.ts'

export interface Issue {
  code: string
  severity: 'error' | 'warn' | 'info'
  where: string
  message: string
  fix: string
  data?: Record<string, number | string>
}

export interface DiagnoseInput {
  scene: ResolvedScene
  camera: Camera
  stats?: RenderStats
  /** 成品图的画质度量（目标见 render/quality.ts）；缺省则不判画质 */
  quality?: import('../render/quality.ts').QualityMetrics
  humanScale?: string
  /** 场景文档里声明的语义标签映射：solidId → 角色（door/counter/sign/...） */
  roles?: Record<string, string>
}

function bboxVolume(b: Bounds): number {
  return Math.max(0, b.max[0] - b.min[0]) * Math.max(0, b.max[1] - b.min[1]) * Math.max(0, b.max[2] - b.min[2])
}

function overlap1D(a0: number, a1: number, b0: number, b1: number): number {
  return Math.max(0, Math.min(a1, b1) - Math.max(a0, b0))
}

/** 两个实体的接触判定：某一轴近贴（< 2cm）且在另外两轴有实质重叠。 */
function contactKind(a: Bounds, b: Bounds, tol = 0.02): 'above' | 'below' | 'side' | null {
  const ox = overlap1D(a.min[0], a.max[0], b.min[0], b.max[0])
  const oy = overlap1D(a.min[1], a.max[1], b.min[1], b.max[1])
  const oz = overlap1D(a.min[2], a.max[2], b.min[2], b.max[2])
  const wA = a.max[0] - a.min[0], wB = b.max[0] - b.min[0]
  const dA = a.max[2] - a.min[2], dB = b.max[2] - b.min[2]
  if (Math.abs(a.min[1] - b.max[1]) < tol && ox > 0.3 * Math.min(wA, wB) && oz > 0.3 * Math.min(dA, dB)) return 'above'
  if (Math.abs(a.max[1] - b.min[1]) < tol && ox > 0.3 * Math.min(wA, wB) && oz > 0.3 * Math.min(dA, dB)) return 'below'
  if (ox > 0.2 * Math.min(wA, wB) && oy > 0.2 * Math.min(a.max[1] - a.min[1], b.max[1] - b.min[1])) {
    if (Math.abs(a.min[2] - b.max[2]) < tol || Math.abs(a.max[2] - b.min[2]) < tol) return 'side'
    if (Math.abs(a.min[0] - b.max[0]) < tol || Math.abs(a.max[0] - b.min[0]) < tol) return 'side'
  }
  return null
}

const ROLE_LIMITS: Record<string, { key: keyof typeof ERGONOMICS; measure: 'height' | 'elevation' }> = {
  door: { key: 'doorHeight', measure: 'height' },
  counter: { key: 'counterHeight', measure: 'height' },
  // 招牌判的是「下沿离地」，不是面板本身多高
  sign: { key: 'signClearance', measure: 'elevation' },
  bollard: { key: 'streetFurniture', measure: 'height' },
  cone: { key: 'streetFurniture', measure: 'height' },
  shelf: { key: 'shelfReach', measure: 'height' },
  bin: { key: 'streetFurniture', measure: 'height' }
}

export function diagnose(input: DiagnoseInput): Issue[] {
  const issues: Issue[] = []
  const { scene, camera, stats } = input
  const hs = human(input.humanScale ?? 'adult-1.72')

  // ---- 1. 比例尺
  for (const s of scene.solids) {
    const role = input.roles?.[s.id]
    if (!role) continue
    const lim = ROLE_LIMITS[role]
    if (!lim) continue
    const range = ERGONOMICS[lim.key] as [number, number]
    const h = lim.measure === 'height' ? s.bounds.max[1] - s.bounds.min[1] : s.bounds.min[1]
    if (h < range[0] || h > range[1]) {
      const target = (range[0] + range[1]) / 2
      issues.push({
        code: 'SCALE-HUMAN',
        severity: 'warn',
        where: s.id,
        message: role + (lim.measure === 'height' ? ' 的高度 ' : ' 的下沿离地 ') + h.toFixed(2) + ' m 不在 ' + range[0] + '–' + range[1] + ' m 区间（' + hs.name + ' 基准）',
        fix: lim.measure === 'height'
          ? '把 height 从 ' + h.toFixed(2) + ' 改成 ' + target.toFixed(2) + ' m，或把标签从 "' + role + '" 改成与实际用途相符的角色'
          : '把该部件沿 y 移到下沿 ' + target.toFixed(2) + ' m（当前 ' + h.toFixed(2) + ' m），或把标签从 "' + role + '" 改成 window / panel 这类不承担净空承诺的角色',
        data: { measure: lim.measure, value: +h.toFixed(3), min: range[0], max: range[1] }
      })
    }
  }

  // ---- 2/3. 穿模与悬空（按实例合并后的实体看，避免部件之间的正常拼接被误报）
  const groups = new Map<string, { bounds: Bounds; parts: string[]; tags: string[] }>()
  for (const s of scene.solids) {
    const key = s.id.split('.')[0]
    const g = groups.get(key)
    if (!g) {
      groups.set(key, { bounds: { min: [...s.bounds.min], max: [...s.bounds.max] }, parts: [s.id], tags: [...s.tags] })
    } else {
      for (let k = 0; k < 3; k++) {
        g.bounds.min[k] = Math.min(g.bounds.min[k], s.bounds.min[k])
        g.bounds.max[k] = Math.max(g.bounds.max[k], s.bounds.max[k])
      }
      g.parts.push(s.id)
      for (const t of s.tags) if (!g.tags.includes(t)) g.tags.push(t)
    }
  }
  const groupList = Array.from(groups.entries())
  for (let i = 0; i < groupList.length; i++) {
    for (let j = i + 1; j < groupList.length; j++) {
      const [ia, a] = groupList[i]
      const [ib, b] = groupList[j]
      // 地面/铺装这种「托着一切」的实体不参与穿模判定；上下相接（叠放/落地）也不算
      if (a.tags.includes('ground') || b.tags.includes('ground')) continue
      // 相邻建筑共墙（你中有我）是有意的，不参与穿模判定
      if (a.tags.includes('adjacent') || b.tags.includes('adjacent')) continue
      if (contactKind(a.bounds, b.bounds) === 'above' || contactKind(a.bounds, b.bounds) === 'below') continue
      const v = aabbOverlapVolume(a.bounds, b.bounds)
      const vmin = Math.min(bboxVolume(a.bounds), bboxVolume(b.bounds))
      if (v > 1e-4 && v > 0.002 * vmin) {
        const dx = Math.min(a.bounds.max[0], b.bounds.max[0]) - Math.max(a.bounds.min[0], b.bounds.min[0])
        const dy = Math.min(a.bounds.max[1], b.bounds.max[1]) - Math.max(a.bounds.min[1], b.bounds.min[1])
        const dz = Math.min(a.bounds.max[2], b.bounds.max[2]) - Math.max(a.bounds.min[2], b.bounds.min[2])
        const axis = dx <= dy && dx <= dz ? 'x' : dy <= dz ? 'y' : 'z'
        const need = (axis === 'x' ? dx : axis === 'y' ? dy : dz) + 0.02
        issues.push({
          code: 'INV-CLIP',
          severity: 'warn',
          where: ia + ' × ' + ib,
          message: '两个实体的包围盒相交 ' + v.toFixed(3) + ' m³（重叠 ' + dx.toFixed(2) + '/' + dy.toFixed(2) + '/' + dz.toFixed(2) + ' m）',
          fix: '沿 ' + axis + ' 轴把 ' + ib + ' 移开 ' + need.toFixed(2) + ' m，或给该部件加 tag "embedded" 声明这是有意嵌入（窗框里的玻璃这类）',
          data: { volume: +v.toFixed(4), axis }
        })
      }
    }
  }
  for (const [name, g] of groupList) {
    if (g.bounds.min[1] > 0.03) {
      let supported = false
      // 逐实体判接触：按组算会被「同组里最高的部件」带偏（例如场地组里一根 0.16m 的排水沟）
      for (const s2 of scene.solids) {
        if (s2.id.startsWith(name + '.')) continue
        if (s2.bounds.max[1] < g.bounds.min[1] - 0.03) continue
        const ck = contactKind(g.bounds, s2.bounds)
        if (ck === 'above' || ck === 'side') { supported = true; break }
      }
      if (!supported) {
        issues.push({
          code: 'INV-FLOAT',
          severity: 'error',
          where: name,
          message: '底部离地 ' + g.bounds.min[1].toFixed(2) + ' m，且没有与任何实体接触',
          fix: '给它的 place 加 on: "ground"（或 against 到实际支撑面），把底部降到 ' + g.bounds.min[1].toFixed(2) + ' m 以下；若是有意悬空（吊装、飞行道具）加 tag "suspended"',
          data: { clearance: +g.bounds.min[1].toFixed(3) }
        })
      }
    }
  }

  // ---- 4. 法线一致 + 5. 非流形 / 不闭合（逐实体）
  for (const s of scene.solids) {
    if (s.tags.includes('no-diagnose')) continue
    const m = s.mesh
    if (m.tri.length === 0) {
      issues.push({ code: 'INV-EMPTY', severity: 'error', where: s.id, message: '网格为空', fix: '检查 shape 参数（尺寸为 0 或布尔把整个实体切没了）' })
      continue
    }
    let badNormals = 0
    for (let t = 0; t < m.tri.length / 3; t++) {
      const fn = faceNormal(m, t)
      const i = m.tri[t * 3] * 3
      const d = fn[0] * m.n[i] + fn[1] * m.n[i + 1] + fn[2] * m.n[i + 2]
      if (d < 0.2) badNormals++
    }
    if (badNormals > 0) {
      const pct = (badNormals / (m.tri.length / 3)) * 100
      issues.push({
        code: 'INV-NORMAL',
        severity: 'warn',
        where: s.id,
        message: badNormals + ' 个三角形的顶点法线与绕向不一致（' + pct.toFixed(1) + '%）',
        fix: '该形体在生成时绕向被翻转：检查 mirror 的轴、负缩放，或 span 的两端点顺序；布尔之后出现则把该部件标 no-diagnose 并只切不封口',
        data: { bad: badNormals, pct: +pct.toFixed(1) }
      })
    }
    if (m.tri.length / 3 > 8) {
      const { map } = weld(m, 1e-5)
      const edges = new Map<number, number>()
      for (let t = 0; t < m.tri.length; t += 3) {
        const g = [map[m.tri[t]], map[m.tri[t + 1]], map[m.tri[t + 2]]]
        for (let k = 0; k < 3; k++) {
          const a = g[k], b = g[(k + 1) % 3]
          const key = a < b ? a * 1e7 + b : b * 1e7 + a
          edges.set(key, (edges.get(key) ?? 0) + 1)
        }
      }
      let open = 0, nonman = 0
      for (const c of edges.values()) { if (c === 1) open++; else if (c > 2) nonman++ }
      if (open > 0 || nonman > 0) {
        issues.push({
          code: 'INV-MANIFOLD',
          severity: open > 0 ? 'warn' : 'error',
          where: s.id,
          message: '边统计：' + open + ' 条开边（只被 1 个面使用）、' + nonman + ' 条非流形边（>2 个面）',
          fix: open > 0
            ? '若形体是布尔结果：切割体的接缝没缝合（曲面切割目前只按位置插点），改用盒/柱切割体，或把该部件标 no-diagnose；若是薄片（贴花、玻璃）则属预期，改用 double 单面片'
            : '同一位置有重复三角形：检查 mirror 的 gap 是否为 0（镜像后与原体完全重合）',
          data: { open, nonman }
        })
      }
    }
  }

  // ---- 6. 曝光
  if (stats) {
    if (stats.clippedHighlight > 0.02) {
      issues.push({
        code: 'EXP-CLIP-HIGH',
        severity: 'warn',
        where: 'render',
        message: '高光截止：' + (stats.clippedHighlight * 100).toFixed(1) + '% 的像素在曝光后仍 ≥ 1.0',
        fix: '把灯牌的自发光强度（light.sign / signBoost）降到 ' + (0.6).toFixed(2) + ' 倍，或把曝光目标从 ' + stats.exposure.toFixed(2) + ' 降到 ' + (stats.exposure * 0.8).toFixed(2),
        data: { clipped: +(stats.clippedHighlight * 100).toFixed(2), exposure: +stats.exposure.toFixed(2) }
      })
    }
    if (stats.exposure <= LIGHT_MIN || stats.exposure >= LIGHT_MAX) {
      issues.push({
        code: 'EXP-RANGE',
        severity: 'warn',
        where: 'render',
        message: '解出的曝光 ' + stats.exposure.toFixed(2) + '（EV ' + stats.ev.toFixed(2) + '）触到预设区间边界',
        fix: '调整灯光预设的 intensity（当前主光 ×' + stats.exposure.toFixed(2) + '）或把 exposure.target 从预设值改到 ' + stats.meanLuma.toFixed(3),
        data: { exposure: +stats.exposure.toFixed(2), meanLuma: +stats.meanLuma.toFixed(4) }
      })
    }
  }

  // ---- 7. 贴图密度（按材质特征尺度在屏幕上的像素大小）
  const tanY = Math.tan((camera.verticalFov * Math.PI) / 360)
  for (const s of scene.solids) {
    const m = MATERIALS[s.look]
    if (!m || !m.grain || m.pattern === 'none' || !m.pattern) continue
    const c: [number, number, number] = [(s.bounds.min[0] + s.bounds.max[0]) / 2, (s.bounds.min[1] + s.bounds.max[1]) / 2, (s.bounds.min[2] + s.bounds.max[2]) / 2]
    const d = Math.hypot(c[0] - camera.eye[0], c[1] - camera.eye[1], c[2] - camera.eye[2])
    const mPerPx = (2 * d * tanY) / camera.height
    const px = m.grain / mPerPx
    if (px < 2.0) {
      issues.push({
        code: 'TEX-DENSITY',
        severity: 'warn',
        where: s.id,
        message: s.look + ' 的特征尺度 ' + m.grain.toFixed(2) + ' m 在 ' + d.toFixed(1) + ' m 处只有 ' + px.toFixed(2) + ' 像素/格，会闪烁',
        fix: '把该材质的 grain 从 ' + m.grain.toFixed(2) + ' 提到 ' + (m.grain * 2.5).toFixed(2) + ' m（或在距机位 > ' + (d * 2.5).toFixed(0) + ' m 处改用 grain 更大的材质）',
        data: { pxPerCell: +px.toFixed(2), grain: m.grain, distance: +d.toFixed(1) }
      })
    } else if (px > 900) {
      issues.push({
        code: 'TEX-DENSITY',
        severity: 'info',
        where: s.id,
        message: s.look + ' 的特征尺度 ' + m.grain.toFixed(2) + ' m 在 ' + d.toFixed(1) + ' m 处占 ' + px.toFixed(0) + ' 像素，几乎看不到纹理',
        fix: '把 grain 降到 ' + (m.grain / 3).toFixed(2) + ' m 让纹理在这个距离可读',
        data: { pxPerCell: +px.toFixed(2), grain: m.grain, distance: +d.toFixed(1) }
      })
    }
  }

  // ---- 画质目标（不达标就报，带可执行改法；不靠作者肉眼调参）
  if (input.quality) {
    const checks = checkTargets(input.quality, 'global')
    for (const c of checks) {
      if (c.pass) continue
      const lo = c.value < c.min
      const fix = QUALITY_FIX[c.name] ?? '按 render/quality.ts 的区间调整对应参数'
      issues.push({
        code: 'QUALITY-' + c.name.toUpperCase(),
        severity: 'warn',
        where: 'frame',
        message: c.name + ' 实测 ' + c.value.toFixed(4) + '，目标区间 [' + c.min + ', ' + c.max + ']（参考图 ' + c.ref + '），' + (lo ? '偏低' : '偏高'),
        fix,
        data: { value: c.value, min: c.min, max: c.max, ref: c.ref }
      })
    }
  }

  void meshStats
  return issues
}

/** 每个画质目标的「改哪里」：只改一个地方，且能直接落到参数名上。 */
const QUALITY_FIX: Record<string, string> = {
  p50: '整体亮度：调 light preset 的 exposure.target（中位数偏低→调高 target，偏高→调低），不要改单个材质反照率',
  p90: '高光面积过大：压 sign.panel / interior.lightbox 的 emissive，或把亮面材质反照率降一档',
  p95: '高光平台：招牌 emissive × signBoost 的乘积要让 aces(emis×exposure)≈0.63；改 emissive 不要改曝光',
  p99: '仍有像素在高光平台之上：检查是否有第二块高亮面（灯箱/窗）超过招牌亮度',
  dark: '暗部占比不足：整张偏亮，调 exposure.target 或降低 ambient',
  shadow: '阴影区占比异常：检查 AO 强度与 indirect 光的比例',
  mid: '中间调面积：玻璃/店内整体亮度偏高，降 interior 材质反照率或玻璃透射',
  highlight: '亮部面积过大：多半是发光面或湿地面反射过亮',
  blown: '过曝面积：降低最亮发光面的 emissive 或 exposure.target',
  localContrastP50: '暗部细节太干净：给墙面/路面加 grain 图案（pattern: grain），或加强 AO',
  localContrastMean: '整体细节密度：增加几何细节（板缝、线脚、管道）或纹理特征尺度',
  edgeP90: '边缘过软：检查抗锯齿与贴图分辨率，必要时提高渲染分辨率',
  edgeShare: '细节密度不足：加立面/街道小物（板缝、落水、排水沟、护柱反光带）',
  bottomMean: '湿地面整体太暗：提高 paver.wet/asphalt.wet 的反照率或提 reflection 权重',
  bottomP95: '湿地面亮痕不足：提点光高光增益（wetSpec gain）或反射增益',
  bottomVerticalAutocorr: '倒影没有被拉长：加大反射的竖向模糊跨度（spanPx）',
  topMean: '上半区亮度：天空与上层立面，检查 sky 与 fog',
  midBandMean: '中带亮度：玻璃与店内，降 interior 反照率或玻璃表面反射'
}

const LIGHT_MIN = 0.5
const LIGHT_MAX = 3.2

export function summarize(issues: Issue[]): { errors: number; warns: number; infos: number } {
  return {
    errors: issues.filter((i) => i.severity === 'error').length,
    warns: issues.filter((i) => i.severity === 'warn').length,
    infos: issues.filter((i) => i.severity === 'info').length
  }
}

export function formatIssues(issues: Issue[], limit = 20): string {
  if (!issues.length) return '（无问题）'
  const lines: string[] = []
  for (const i of issues.slice(0, limit)) {
    lines.push('[' + i.severity.toUpperCase() + '] ' + i.code + ' @ ' + i.where + '\n    ' + i.message + '\n    → 改法: ' + i.fix)
  }
  if (issues.length > limit) lines.push('… 还有 ' + (issues.length - limit) + ' 条')
  return lines.join('\n')
}
