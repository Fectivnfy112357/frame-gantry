import type { Thresholds } from './project.ts'
import type { GateId } from './verdict.ts'
import { digestOf } from './digest.ts'

export type CompareMode = 'C1' | 'C2' | 'C3'

export interface BaselineRef {
  id: string
  source: 'self-compare' | 'registered'
  fingerprintDigest: string
}

export interface Waiver {
  subject: string
  approver: string
  expiresAtVersion: string
  gateId: GateId
  ruleId: string
}

export interface RenderFingerprint {
  // 输入同一性
  projectDigest: string
  planDigest: string
  themeDigest: string
  registryDigest: string
  moduleDigest: string
  assetDigest: string
  // 工具同一性
  sdkVersion: string
  hostFramesVersion: string
  ffmpegVersion: string
  ffprobeVersion: string
  // 环境同一性（可复现四条件的载体）
  machineId: string
  fontDigest: string
  chromeVersion: string
  chromeFlagsBackend: string[]
  rasterBackend: 'chrome-swiftshader' | 'chrome-gpu' | 'node-skia'
  workers: number
  fps: number
  width: number
  height: number
  durationFrames: number
  seed: number
  renderMode: 'standard' | 'no-3d'
  thresholds: Thresholds
  // 比较语境
  baselineId: string | null
  baselineSource: 'self-compare' | 'registered' | null
  envDriftAllowed: boolean
  /** 观测值；'unknown' 表示宿主没给捕获模式（不得用 argv 推导冒充） */
  captureModeActual: 'beginframe' | 'screenshot' | 'unknown'
  // 只记录不比较
  hostDerivedFlags: string[]
  // 留痕
  gatesExecuted: GateId[]
  forcedGates: Array<{ gateId: GateId; reason: string; operator: string }>
  waivers: Waiver[]
  status: 'qualified' | 'unverified'
  /** v0.2（§8 A16）：入口与因前段阻断而跳过的门，避免 G31 把 skippedByBlock 误报成跳门 */
  entry?: 'declare' | 'preflight' | 'probe' | 'render' | 'full'
  skippedByBlock?: GateId[]
  /**
   * 本次渲染里**是否至少有一枚实例的模态会拿到采样格**（P4 起写实际值，此前恒 false）。
   * **只加字段不改语义**：它是**只记录不比较**字段（见 FINGERPRINT_RECORD_ONLY_FIELDS），
   * 取值按 `manifest.modality` 判定（§9.1 第 7 条：只对 D2 矢量路径所在的模态开）——
   * 与组件是否真的调用无关：不调用 `ctx.supersample` 的 DOM 实例、甚至只声明了 DOM 模态
   * 却走 1×1 路径的实例，本字段都是 true。别把它读成「这一帧真的有超采样像素」。
   * 采样格 n×n 是策略常量，不是逐次输入，因此不进本字段（记录在 architecture §5.9）。
   */
  supersample: boolean
  /**
   * P2 预留位（B11）：段并行数。现状 `argv.ts` 拒绝 `workers>1`，因此恒为 1；
   * 段并行（L3）验收前不得在这位写任何实测倍数。
   */
  segmentParallelism: number
}

export interface FingerprintComparison {
  mode: CompareMode
  reasons: string[]
}

/**
 * §2.7 的 planDigest 取法：**剔除 reproStrategy**。
 * reproStrategy 决定「怎么比较」（self-compare / registered-baseline），不是渲染输入；
 * 若把它算进输入同一性，切到 registered-baseline 的那一刻就必然 C3，基线比对永远无法成立。
 * 只影响 fingerprint.planDigest；artifact.planDigest 仍是整份 plan 的摘要（绑定落盘计划）。
 */
export function fingerprintPlanDigest(plan: unknown): string {
  const { reproStrategy: _compareMode, ...inputs } = plan as Record<string, unknown>
  void _compareMode
  return digestOf(inputs)
}

/**
 * UT-EV-01：fingerprint 的字段集合（只增）。这份常量与 packages/engine/schema/contracts/fingerprint.json
 * 的快照互为对照；真实运行的产物再在 tests/e2e/deliver.test.ts 里复核一次「快照 ⊆ 实际指纹」。
 */
export const FINGERPRINT_FIELDS = [
  'projectDigest',
  'planDigest',
  'themeDigest',
  'registryDigest',
  'moduleDigest',
  'assetDigest',
  'sdkVersion',
  'hostFramesVersion',
  'ffmpegVersion',
  'ffprobeVersion',
  'machineId',
  'fontDigest',
  'chromeVersion',
  'chromeFlagsBackend',
  'rasterBackend',
  'workers',
  'fps',
  'width',
  'height',
  'durationFrames',
  'seed',
  'renderMode',
  'thresholds',
  'baselineId',
  'baselineSource',
  'envDriftAllowed',
  'captureModeActual',
  'hostDerivedFlags',
  'gatesExecuted',
  'forcedGates',
  'waivers',
  'status',
  'entry',
  'skippedByBlock',
  'supersample',
  'segmentParallelism'
] as const

/** C1 参与比较的字段（§2.7 表）——顺序无关的集合必须逐元素比较。 */
const COMPARE_FIELDS = [
  'projectDigest',
  'planDigest',
  'themeDigest',
  'registryDigest',
  'moduleDigest',
  'assetDigest',
  'sdkVersion',
  'hostFramesVersion',
  'ffmpegVersion',
  'ffprobeVersion',
  'machineId',
  'fontDigest',
  'chromeVersion',
  'chromeFlagsBackend',
  'rasterBackend',
  'workers',
  'fps',
  'width',
  'height',
  'durationFrames',
  'seed',
  'renderMode',
  'thresholds',
  'captureModeActual'
] as const

/** 只记录不比较（hostDerivedFlags / baseline* / gatesExecuted / forcedGates / waivers / status）。 */
export const FINGERPRINT_RECORD_ONLY_FIELDS = [
  'hostDerivedFlags',
  'baselineId',
  'baselineSource',
  'gatesExecuted',
  'forcedGates',
  'waivers',
  'status',
  'entry',
  'skippedByBlock',
  'supersample',
  'segmentParallelism'
] as const

/** §2.7：返回三值。C2 只能由调用者显式请求，不进入自动判定。 */
export function compareFingerprints(
  a: RenderFingerprint,
  b: RenderFingerprint,
  opts?: { requestC2?: boolean }
): FingerprintComparison {
  if (opts?.requestC2) return { mode: 'C2', reasons: ['explicitly-requested'] }
  const reasons: string[] = []
  if (a.envDriftAllowed || b.envDriftAllowed) reasons.push('env-drift')
  for (const f of COMPARE_FIELDS) {
    if (!deepEqual((a as unknown as Record<string, unknown>)[f], (b as unknown as Record<string, unknown>)[f]))
      reasons.push(f)
  }
  return { mode: reasons.length === 0 ? 'C1' : 'C3', reasons }
}

export function deepEqual(x: unknown, y: unknown): boolean {
  if (x === y) return true
  if (typeof x !== typeof y) return false
  if (Array.isArray(x) && Array.isArray(y)) {
    if (x.length !== y.length) return false
    return x.every((v, i) => deepEqual(v, y[i]))
  }
  if (x && y && typeof x === 'object' && typeof y === 'object') {
    const xs = x as Record<string, unknown>
    const ys = y as Record<string, unknown>
    const kx = Object.keys(xs)
    const ky = Object.keys(ys)
    if (kx.length !== ky.length) return false
    for (const k of kx) if (!deepEqual(xs[k], ys[k])) return false
    return true
  }
  return false
}
