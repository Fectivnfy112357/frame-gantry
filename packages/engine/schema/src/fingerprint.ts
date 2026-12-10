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

/**
 * 求解降级记录（D5）：预算超限时**必须**留痕，不许只在日志里。
 *
 * `errorBound` 是「降级后的表与逐帧表的最大差」——有它，验收方能判「这个误差能不能接受」；
 * 没有它就只剩一句「降级了」，等于没说。`storageMode` 记录实际存储形态（`baked` / `keyframes`），
 * 因为「关键帧 + 插值」与「逐帧烘焙」是两种产物，不能共用一句话。
 */
export interface AuthoringDegradedRecord {
  /** 出问题的节点 / 实体 / 轨道 id */
  node: string
  level: 'L0' | 'L1' | 'L2'
  reason: string
  /** 降级带来的误差上限（与未降级的逐帧表比，归一化值） */
  errorBound?: number
  storageMode?: 'baked' | 'keyframes'
}

/** fingerprint 契约的版本（快照 contracts/fingerprint.json 必须与之相等）。 */
export const FINGERPRINT_VERSION = '1.1.0'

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
  /**
   * **V 集合**（设计 §2.10，D3/D4）：本次渲染用到的资产文档的变体选择结果。
   * 形如 `<docKey>#<setName> → 选择值`，键排序、值来自 `select ?? options[0]`。
   * 它是**参与比较**的字段：同一个文档换一个变体就是另一份输入，不能判 C1。
   */
  variantSelections: Record<string, string>
  /**
   * **T 集合**（设计 §2.10）：authoring 求解器的版本。生成器版本不锁，同一份文档
   * 换一版求解器就可能出另一种几何——那正是「同输入不同出图」最难发现的一种。
   */
  authoringVersion: string
  /**
   * 本批的降级留痕（D5）：求解超预算 / 布尔失败等显式降级。只记录不比较——
   * 它是**产物侧的观测**（同输入在不同预算下可以给不同降级），与 `gatesExecuted` 同类。
   */
  authoringDegraded: AuthoringDegradedRecord[]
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
  'segmentParallelism',
  'variantSelections',
  'authoringVersion',
  'authoringDegraded'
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
  'captureModeActual',
  // V/T 集合（§2.10）：变体选择与求解器版本都是**输入同一性**的一部分
  'variantSelections',
  'authoringVersion'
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
  'segmentParallelism',
  'authoringDegraded'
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
  // §2.10「任一集合缺项即 needs-evidence，不得判合格」：1.0.0 的旧指纹没有 V/T 两集合，
  // 与 1.1.0 比时不能靠「补缺省」判 C1——那等于把「没记录」当成「记录为空」。
  for (const f of ['variantSelections', 'authoringVersion'] as const) {
    const hasA = (a as unknown as Record<string, unknown>)[f] !== undefined
    const hasB = (b as unknown as Record<string, unknown>)[f] !== undefined
    if (!hasA || !hasB) reasons.push(f + '-missing')
  }
  for (const f of COMPARE_FIELDS) {
    if (!deepEqual((a as unknown as Record<string, unknown>)[f], (b as unknown as Record<string, unknown>)[f]))
      reasons.push(f)
  }
  return { mode: reasons.length === 0 ? 'C1' : 'C3', reasons }
}

/**
 * fingerprint 契约 1.0.0 → 1.1.0 的显式迁移（D3/D5）。
 *
 * 纪律与 plan / manifest 侧一致：**只补「这本就是缺省」的东西，不猜值**。
 *  1.0.0 → 1.1.0 只增三个字段（`variantSelections` / `authoringVersion` / `authoringDegraded`），
 *  且这三个都是「旧产物根本没记录」而不是「旧产物记录为空」——所以迁移**不补空值**，
 *  只升版本号并留一条 warn：这份指纹不能与 1.1.0 判 C1（`compareFingerprints` 会用
 *  `*-missing` 把它判成 C3，而不是让它静默通过）。
 */
export interface MigratedFingerprint {
  fingerprint: Record<string, unknown>
  migrations: string[]
  warnings: string[]
}

export const FINGERPRINT_V1_1_FIELDS = ['variantSelections', 'authoringVersion', 'authoringDegraded'] as const

export function migrateFingerprint(raw: unknown): MigratedFingerprint {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) {
    return { fingerprint: {}, migrations: [], warnings: ['E_FINGERPRINT_MALFORMED: expected an object'] }
  }
  const input = raw as Record<string, unknown>
  const from = typeof input.contractVersion === 'string' ? input.contractVersion : '1.0.0'
  if (from === FINGERPRINT_VERSION) {
    return { fingerprint: { ...input }, migrations: [], warnings: [] }
  }
  if (from !== '1.0.0') {
    return {
      fingerprint: { ...input },
      migrations: [],
      warnings: [
        'E_FINGERPRINT_VERSION_UNSUPPORTED: ' + from + ' has no registered migration to ' + FINGERPRINT_VERSION
      ]
    }
  }
  const missing = FINGERPRINT_V1_1_FIELDS.filter((k) => input[k] === undefined)
  const fingerprint: Record<string, unknown> = { ...input, contractVersion: FINGERPRINT_VERSION }
  return {
    fingerprint,
    migrations: ['1.0.0->' + FINGERPRINT_VERSION],
    warnings:
      missing.length === 0
        ? []
        : [
            'V/T sets missing in a 1.0.0 fingerprint (' +
              missing.join(', ') +
              '): not filled with defaults — such a fingerprint cannot be compared as C1'
          ]
  }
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
