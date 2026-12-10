/**
 * tone.roles —— 音调角色：部件只标「墨线 / 暗部 / 中间 / 亮部 / 高光」，
 * 档位由引擎按**光向 + 形体 + 网点可辨性**算出来。
 *
 * 三条判据在这里兑现：
 *   1. 角色 → 音调不是一个数，而是一个**点径区间**：区间宽度由相邻部件的可辨余量决定，
 *      所以「画出来的过渡」永远够看得见，且不会挤掉旁边那件的点径差；
 *   2. 相邻部件（在网点格上挨着或重叠）的点径差必须 ≥ 阈值：先收窄区间，再拉开中心，
 *      都做不到才报冲突（冲突带实测值与改法）；
 *   3. 所有换算只在**点径空间**（radius / pitch）里做：网点屏的半径是音调的开方，
 *      在音调空间里等距分配，落到网点上就是不等距——这正是上一版「四轮都塌」的原因。
 *
 * 本模块不实现网点数学：toneToNorm / normToTone 由调用方从 @framegantry/raster 注入。
 */
import type { Vec2 } from '../geometry/vec.ts'
import type { Polygon } from '../geometry/path.ts'
import { cellMask, createCellCanvas, masksTouch, type CellCanvas } from '../rasterize/gridfill.ts'

export const TONE_ROLES = ['ink', 'shadow', 'mid', 'light', 'highlight'] as const
export type ToneRole = (typeof TONE_ROLES)[number]

export function isToneRole(x: unknown): x is ToneRole {
  return typeof x === 'string' && (TONE_ROLES as readonly string[]).includes(x)
}

export function roleIndex(role: ToneRole): number {
  return TONE_ROLES.indexOf(role)
}

/**
 * 角色中心（点径 / pitch 的比例）。5 个角色在 0..0.42 的点径量程上均分：
 * 0.09–0.10 的间距 × pitch 10 = 每级 0.9–1.0px，是「10px 网点点下还能分出来」的上限。
 */
export const ROLE_CENTERS_NORM: Record<ToneRole, number> = {
  ink: 0.03,
  shadow: 0.13,
  mid: 0.22,
  light: 0.31,
  highlight: 0.4
}

/**
 * 同一角色的两件是**同一材质**：它们相邻读成一块是正确结果，不该被判成「分不开」。
 * 要让两块分开，作者给不同角色；这条判据由音调分离与诊断共用（一处定义，两处引用）。
 */
export function rolesMustSeparate(a: ToneRole, b: ToneRole): boolean {
  return a !== b
}

/** 平涂角色：一条线/一个高光内部的明暗在网点点下不可辨，给了也是噪声。 */
const FLAT_ROLES: ReadonlySet<ToneRole> = new Set<ToneRole>(['ink', 'highlight'])

export interface DotScale {
  /** 音调 0..1 → 点径（pitch 的比例） */
  toneToNorm: (tone: number) => number
  /** 点径 → 音调（反解，用于把「拉开多少」换算成音调） */
  normToTone: (norm: number) => number
  /** 屏允许的最大点径（pitch 的比例） */
  maxNorm: number
}

/**
 * 网点邻接：两件在网点格上挨着（8 邻域）或同格重叠就算「相邻」。
 * 这是音调分离与诊断共用的唯一邻接判据——判据一旦分两处写，两边就会给出不同的「相邻」。
 */
export function gridAdjacency(
  items: ReadonlyArray<{ id: string; polygon: Polygon }>,
  canvas: CellCanvas
): AdjacencyPair[] {
  const masks = items.map((it) => ({ id: it.id, mask: cellMask(it.polygon, canvas) }))
  const pairs: AdjacencyPair[] = []
  for (let i = 0; i < masks.length; i++) {
    for (let j = i + 1; j < masks.length; j++) {
      const a = masks[i] as { id: string; mask: ReturnType<typeof cellMask> }
      const b = masks[j] as { id: string; mask: ReturnType<typeof cellMask> }
      if (masksTouch(a.mask, b.mask)) pairs.push({ a: a.id, b: b.id })
    }
  }
  return pairs
}

/** 建一份复用的采样画布（诊断与邻接都要它，别各建一份）。 */
export function gridCanvas(width: number, height: number, pitch: number): CellCanvas {
  return createCellCanvas(Math.max(1, Math.ceil(width / pitch)), Math.max(1, Math.ceil(height / pitch)), pitch, [0, 0])
}

export interface RoleInput {
  id: string
  role: ToneRole
  bbox: { x: number; y: number; w: number; h: number }
}

export interface AdjacencyPair {
  a: string
  b: string
}

export interface RoleAssignment {
  role: ToneRole
  /** 目标点径（pitch 的比例） */
  norm: number
  /** 点径对应的音调（0..1），送进音调直通路径 */
  tone: number
  /** 内部过渡幅度（± norm） */
  spread: number
  gradient?: { normal: [number, number]; from: number; to: number }
  formShade?: { radiusCells: number; near: number; far: number }
}

export interface ToneAdjustment {
  id: string
  kind: 'spread' | 'pull'
  fromNorm: number
  toNorm: number
  fromSpread: number
  toSpread: number
  /** 因为和谁太近 */
  against: string
  detail: string
}

export interface ToneConflict {
  a: string
  b: string
  measuredPx: number
  requiredPx: number
  fix: string
}

export interface AssignOptions {
  light: Vec2
  cell: number
  /** 相邻部件的点径差下限（pitch 的比例） */
  minDeltaNorm: number
  /** 内部过渡幅度上限（pitch 的比例），默认 0.06 */
  spreadCap?: number
  scale: DotScale
  pitch: number
}

export interface AssignResult {
  assignments: Map<string, RoleAssignment>
  adjustments: ToneAdjustment[]
  conflicts: ToneConflict[]
}

function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v
}

function pairKey(a: string, b: string): string {
  return a < b ? a + '\u0000' + b : b + '\u0000' + a
}

/**
 * 分配角色 → 音调。输入是部件与邻接关系，输出是每个部件的点径/音调/内部过渡，
 * 以及「为了让出点径差做过什么」与「做不到的冲突」。
 */
export function assignRoles(
  inputs: readonly RoleInput[],
  adjacency: readonly AdjacencyPair[],
  opts: AssignOptions
): AssignResult {
  const spreadCap = opts.spreadCap ?? 0.06
  const minDelta = opts.minDeltaNorm
  const maxNorm = opts.scale.maxNorm
  const byId = new Map(inputs.map((i) => [i.id, i] as [string, RoleInput]))
  const norm = new Map<string, number>()
  const spread = new Map<string, number>()
  for (const i of inputs) {
    norm.set(i.id, clamp(ROLE_CENTERS_NORM[i.role], 0, maxNorm))
    spread.set(i.id, FLAT_ROLES.has(i.role) ? 0 : spreadCap)
  }
  const pairs = [...adjacency]
    .filter((p) => byId.has(p.a) && byId.has(p.b) && p.a !== p.b)
    .filter((p) => rolesMustSeparate((byId.get(p.a) as RoleInput).role, (byId.get(p.b) as RoleInput).role))
    .sort((p, q) => pairKey(p.a, p.b).localeCompare(pairKey(q.a, q.b)))

  const adjustments: ToneAdjustment[] = []
  const seen = new Set<string>()
  const uniquePairs: AdjacencyPair[] = []
  for (const p of pairs) {
    const k = pairKey(p.a, p.b)
    if (seen.has(k)) continue
    seen.add(k)
    uniquePairs.push(p)
  }

  // ---- 第一步：收窄内部过渡，把点径差让出来 ----
  // 每对需要 |Δ| - (sA + sB) >= minDelta，两件各承担一半的让幅。
  for (let pass = 0; pass < 2; pass++) {
    for (const p of uniquePairs) {
      const na = norm.get(p.a) as number
      const nb = norm.get(p.b) as number
      const sa = spread.get(p.a) as number
      const sb = spread.get(p.b) as number
      const room = Math.abs(na - nb) - minDelta
      const sum = sa + sb
      if (sum <= room + 1e-9) continue
      const k = room <= 0 ? 0 : room / sum
      const nsa = sa * k
      const nsb = sb * k
      if (Math.abs(nsa - sa) > 1e-6) {
        adjustments.push({
          id: p.a,
          kind: 'spread',
          fromNorm: na,
          toNorm: na,
          fromSpread: sa,
          toSpread: nsa,
          against: p.b,
          detail: '内部过渡从 ±' + sa.toFixed(3) + ' 收到 ±' + nsa.toFixed(3) + '，给 "' + p.b + '" 让出点径差'
        })
      }
      if (Math.abs(nsb - sb) > 1e-6) {
        adjustments.push({
          id: p.b,
          kind: 'spread',
          fromNorm: nb,
          toNorm: nb,
          fromSpread: sb,
          toSpread: nsb,
          against: p.a,
          detail: '内部过渡从 ±' + sb.toFixed(3) + ' 收到 ±' + nsb.toFixed(3) + '，给 "' + p.a + '" 让出点径差'
        })
      }
      spread.set(p.a, nsa)
      spread.set(p.b, nsb)
    }
  }

  // ---- 第二步：中心太近就拉开（受角色区间约束，不许跨过相邻角色） ----
  const minGap = Math.min(
    ROLE_CENTERS_NORM.shadow - ROLE_CENTERS_NORM.ink,
    ROLE_CENTERS_NORM.mid - ROLE_CENTERS_NORM.shadow,
    ROLE_CENTERS_NORM.light - ROLE_CENTERS_NORM.mid,
    ROLE_CENTERS_NORM.highlight - ROLE_CENTERS_NORM.light
  )
  const pullLimit = 0.6 * minGap
  for (const p of uniquePairs) {
    const ia = byId.get(p.a) as RoleInput
    const ib = byId.get(p.b) as RoleInput
    let na = norm.get(p.a) as number
    let nb = norm.get(p.b) as number
    const d = Math.abs(na - nb)
    if (d >= minDelta - 1e-9) continue
    const need = minDelta - d
    const shift = Math.min(need / 2 + 1e-6, pullLimit)
    // 暗的一侧往下、亮的一侧往上；同角色时按 id 定序，保证确定性
    let dark = p.a
    let bright = p.b
    if (roleIndex(ia.role) > roleIndex(ib.role)) {
      dark = p.b
      bright = p.a
    } else if (ia.role === ib.role && p.a > p.b) {
      dark = p.b
      bright = p.a
    }
    const beforeA = na
    const beforeB = nb
    if (dark === p.a) {
      na -= shift
      nb += shift
    } else {
      nb -= shift
      na += shift
    }
    norm.set(p.a, clamp(na, 0, maxNorm))
    norm.set(p.b, clamp(nb, 0, maxNorm))
    if (shift <= 1e-6) continue
    adjustments.push({
      id: p.a,
      kind: 'pull',
      fromNorm: beforeA,
      toNorm: norm.get(p.a) as number,
      fromSpread: spread.get(p.a) as number,
      toSpread: spread.get(p.a) as number,
      against: p.b,
      detail: '与 "' + p.b + '" 点径差不足 ' + (minDelta * opts.pitch).toFixed(2) + 'px，中心各拉开 ' + (shift * opts.pitch).toFixed(2) + 'px'
    })
    adjustments.push({
      id: p.b,
      kind: 'pull',
      fromNorm: beforeB,
      toNorm: norm.get(p.b) as number,
      fromSpread: spread.get(p.b) as number,
      toSpread: spread.get(p.b) as number,
      against: p.a,
      detail: '与 "' + p.a + '" 点径差不足 ' + (minDelta * opts.pitch).toFixed(2) + 'px，中心各拉开 ' + (shift * opts.pitch).toFixed(2) + 'px'
    })
  }

  // ---- 第三步：组装 ----
  const assignments = new Map<string, RoleAssignment>()
  for (const i of inputs) {
    const n = norm.get(i.id) as number
    const s = spread.get(i.id) as number
    const loTone = opts.scale.normToTone(clamp(n - s, 0, maxNorm))
    const hiTone = opts.scale.normToTone(clamp(n + s, 0, maxNorm))
    const midTone = opts.scale.normToTone(n)
    const assignment: RoleAssignment = { role: i.role, norm: n, tone: midTone, spread: s }
    if (!FLAT_ROLES.has(i.role) && s > 1e-6) {
      const lx = opts.light.x
      const ly = opts.light.y
      const l = Math.hypot(lx, ly) || 1
      assignment.gradient = { normal: [lx / l, ly / l], from: loTone, to: hiTone }
      const dimCells = Math.min(i.bbox.w, i.bbox.h) / opts.cell
      assignment.formShade = {
        radiusCells: Math.max(1.5, Math.min(24, dimCells * 0.8)),
        near: opts.scale.normToTone(clamp(n - s * 0.7, 0, maxNorm)),
        far: opts.scale.normToTone(clamp(n + s * 0.7, 0, maxNorm))
      }
    }
    assignments.set(i.id, assignment)
  }

  // 残余冲突不由这里报告：判定与改法只有 diagnose.ts 一处（避免两个报告者给出两套说法）
  return { assignments, adjustments, conflicts: [] }
}
