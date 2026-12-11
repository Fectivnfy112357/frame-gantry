import type {
  GateVerdict,
  GateStatus,
  GateStage,
  GateId,
  RenderPlan,
  NormalizedProject,
  ComponentManifestSet,
  BuildArtifact,
  ProbeReport,
  ValidationReport,
  RenderFingerprint,
  RenderMetaEvent,
  InputTrust
} from '@framegantry/schema'
import { WARN_RULE_WHITELIST } from '@framegantry/schema'
import type { FrameStageResult } from '@framegantry/runtime'
import { assertRemediation } from './messages.ts'
export { gatesForEntry } from './entry.ts'
import { gatesForStage, stageGateIds, implementedGateIds, allowForce } from './registry.ts'

export interface ForcedGate {
  gateId: GateId
  reason: string
  operator: string
}
export interface Waiver {
  subject: string
  approver: string
  expiresAtVersion: string
  gateId: GateId
  ruleId: string
  /** 三要素 waiver 的作用点：file:line（G29 的 ctx.raw 按调用点登记） */ target?: string
}

export interface GateContext {
  stage: GateStage
  plan: RenderPlan
  project: NormalizedProject
  manifestSet: ComponentManifestSet
  artifact?: BuildArtifact
  probe?: ProbeReport
  frameStage?: FrameStageResult
  report?: ValidationReport
  media?: {
    path: string
    probe: import('@framegantry/schema').MediaProbe
    audio: import('@framegantry/schema').AudioMeasurement | null
  }
  themeViolations?: Array<{ instance: string; token: string }>
  regionStats?: Array<{
    key: string
    worstFrame: number
    worstRatio: number
    worstMeanDelta: number
    framesJudged: number
    minMeanLuma: number
    /** §10.2：区域内存在非黑像素的帧数（effect 区判据的唯一取数处） */
    framesWithContent?: number
    /** 区域内单像素最大亮度（0–255） */
    maxPixelLuma?: number
  }>
  fingerprint?: RenderFingerprint
  renderMeta?: RenderMetaEvent[]
  faultInjection?: { dropFlags: string[] }
  root: string
  /** Optional component/theme directory from the installed SDK package, separate from the project root. */
  packagedComponentRoot?: string
  workDir: string
  overrides: {
    forced: ForcedGate[]
    waivers: Waiver[]
    envDrift: boolean
    /** §4.3 G24：项目声明「严格隔离」时阻断（调用者提供，RenderPlan 无此字段） */ strictIsolation?: boolean
  }
  /** §4.3 G24 的两个来源：服务器日志（权威）+ 页面 PerformanceObserver（交叉） */
  requests?: {
    available: boolean
    server: import('@framegantry/schema').RequestRecord[] | null
    page?: import('@framegantry/schema').RequestRecord[] | null
  }
  lintStub?: boolean
  slotsByPath?: Record<string, Record<string, unknown>>
  componentDirs?: Record<string, string>
  argv?: string[]
  reproSecondRunHashes?: string[]
  reproFingerprints?: { first: RenderFingerprint; second: RenderFingerprint }
  reproFirstPixels?: string[]
  reproSecondPixels?: string[]
  baseline?: { id: string; fingerprint: RenderFingerprint; frameFileSha256: string[]; framePixelSha256?: string[] }
  /** baseline 模式：本次运行的指纹（没有第二跑时用它和 baseline 做 C1 比较） */
  firstFingerprint?: RenderFingerprint
  priorVerdicts?: GateVerdict[]
  entry?: 'declare' | 'preflight' | 'probe' | 'render' | 'full'
  skippedByBlock?: GateId[]
  /** M2：显式静止区间豁免参数；必须完整覆盖一段重复帧，且带非空 reason。 */
  staticIntervals?: Array<{ startFrame: number; endFrame: number; reason: string }>
  frameStats?: Array<{
    frame: number
    width: number
    height: number
    pixelSha256: string
    meanLuma: number
    diffPrev?: number
  }>
  compareFrameHashes?: string[]
  /** §4.3 G25 的发布审计输入（缺项由各子判据如实报 needs-evidence） */
  publish?: import('@framegantry/schema').PublishAudit
  /** §2.5：ctx.raw 运行期计数（X 类）；null/undefined = 无观测通道，不得当 0 */
  rawCalls?: import('@framegantry/schema').RawCallRecord[] | null
  /** §2.5 D 类：override 的 reason（缺 → G29/OVERRIDE-NO-REASON 记录项） */
  themeOverrideReasons?: Record<string, string>
  /** §4.3 G28：--candidate-version 模式产出的候选版本报告（缺 = 未触发升级流程） */
  candidateProbe?: import('@framegantry/schema').CandidateProbeReport
  /** LINT-THEME-* 的登记例外（三要素 + 作用点） */
  lintWaivers?: Array<{
    ruleId: string
    file: string
    line: number
    subject: string
    approver: string
    expiresAtVersion: string
  }>
}

export interface Gate {
  id: GateId
  stage: GateStage
  title: string
  run(ctx: GateContext): Promise<GateVerdict[]> | GateVerdict[]
}

/**
 * 执行框架（§4.1）：段内串行、不短路；跨段短路由调用方控制；无重试；每条记 durationMs。
 * 汇总阶段做两件机械检查：
 *  1) status==='pass' 且 inputTrust 含 'S' 时必须存在同 ruleId 前缀的 B 类复核，否则降 needs-evidence（UT-GATE-03）
 *  2) block 必须有可执行 remediation（UT-GATE-04）
 */
export async function runGates(stage: GateStage, ctx: GateContext): Promise<GateVerdict[]> {
  const gates = gatesForStage(stage)
  const out: GateVerdict[] = []

  // D5：allowForce 为 false 时 --force 必须被拒绝（单点开关，默认允许但留痕）
  if (!allowForce && ctx.overrides.forced.length > 0) {
    out.push({
      gateId: 'G31',
      ruleId: 'G31/DELIVER-FORCE-DISABLED',
      status: 'block',
      objectKind: 'gate',
      objectId: ctx.overrides.forced[0]!.gateId,
      current: ctx.overrides.forced.length + ' forced gates with allowForce=false',
      limit: 'no --force when D5 rules it out',
      remediation: 'remove --force from the invocation; CI must pass without forcing gates',
      evidence: 'gates/src/registry.ts:allowForce',
      stage,
      semantic: 'F1'
    })
  }
  for (const g of gates) {
    const started = Date.now()
    // 段内先跑的门必须对后跑的门可见（否则 G31 会把同段已实现的 G25/G29 误报成「跳门」）。
    const ctxForGate: GateContext =
      out.length > 0 ? { ...ctx, priorVerdicts: [...(ctx.priorVerdicts ?? []), ...out] } : ctx
    try {
      const vs = await g.run(ctxForGate)
      for (const v of vs) {
        v.stage = stage
        v.durationMs = Date.now() - started
        assertRemediation(v)
        if (v.status === 'warn' && !(v.ruleId in WARN_RULE_WHITELIST)) {
          throw new Error('InternalError: warn ruleId not in closed whitelist: ' + v.ruleId)
        }
        out.push(downgradeIfOrphanTrust(v, out))
      }
    } catch (err) {
      out.push({
        gateId: g.id,
        ruleId: g.id + '/GATE-CRASH',
        status: 'block',
        objectKind: 'gate',
        objectId: g.id,
        current: (err as Error).message.slice(0, 200),
        limit: 'gate implementation must not throw',
        remediation: 'fix gate ' + g.id + ' so it returns verdicts instead of throwing',
        evidence: 'gates-spec:4.1',
        stage,
        durationMs: Date.now() - started,
        semantic: 'F1'
      })
    }
  }
  // §6.1：跳过必须产出 not-implemented 并进报告，不得缺席。
  // 本段应跑但没有任何实现的 gateId 在这里合成一条，使 gatesExecuted 与 plan.gates 可比。
  const implemented = implementedGateIds(stage)
  const alreadyReported = new Set((ctx.priorVerdicts ?? []).map((v) => v.gateId))
  for (const id of stageGateIds(stage)) {
    if (implemented.has(id) || alreadyReported.has(id)) continue
    out.push({
      gateId: id,
      ruleId: id + '/GATE-NOT-IMPLEMENTED',
      status: 'not-implemented',
      objectKind: 'gate',
      objectId: id,
      field: 'gates/src/' + stage.toLowerCase() + '/' + id,
      current: 'no implementation registered for stage ' + stage,
      limit: 'a registered Gate that returns verdicts',
      remediation: 'implement gate ' + id + ' for stage ' + stage + ' or remove it from plan.gates for this entry',
      evidence: 'gates-spec:4.2/' + id,
      stage,
      durationMs: 0,
      semantic: 'F2'
    })
  }

  return out
}

const B_TRUST: InputTrust = 'B'

function downgradeIfOrphanTrust(v: GateVerdict, prior: GateVerdict[]): GateVerdict {
  if (v.status !== 'pass') return v
  const trusts = v.inputTrust ?? []
  if (!trusts.includes('S')) return v
  if (trusts.includes(B_TRUST)) return v
  const prefix = v.ruleId.split('/')[0] ?? v.ruleId
  const hasBCross = prior.some(
    (p) => p.ruleId.startsWith(prefix) && (p.inputTrust ?? []).includes(B_TRUST) && p.status === 'pass'
  )
  if (hasBCross) return v
  return {
    ...v,
    status: 'needs-evidence' as GateStatus,
    current: (v.current ?? '') + ' (S-only, no B cross-check)',
    limit: 'a B-class cross-check with the same ruleId prefix',
    remediation: 'run the B-class recomputation for ' + prefix + ' or record the gap in forcedGates',
    evidence: 'gates-spec:2.5/' + prefix,
    semantic: 'F2'
  }
}

export * from './messages.ts'
export * from './registry.ts'
export * from './thresholds-policy.ts'

/** 供 run() 在跑某段之前先合成「该段未实现」的裁决（G31 需要看到同段门）。 */
export function notImplementedVerdicts(
  stage: GateStage,
  ids: GateId[],
  implemented: ReadonlySet<GateId>
): GateVerdict[] {
  return ids
    .filter((id) => !implemented.has(id))
    .map((id) => ({
      gateId: id,
      ruleId: id + '/GATE-NOT-IMPLEMENTED',
      status: 'not-implemented' as GateStatus,
      objectKind: 'gate' as const,
      objectId: id,
      field: 'gates/src/' + stage.toLowerCase() + '/' + id,
      current: 'no implementation registered for stage ' + stage,
      limit: 'a registered Gate that returns verdicts',
      remediation: 'implement gate ' + id + ' for stage ' + stage + ' or remove it from plan.gates for this entry',
      evidence: 'gates-spec:4.2/' + id,
      stage,
      durationMs: 0,
      semantic: 'F2' as const
    }))
}

export function makeVerdict(i: {
  gateId: GateId
  ruleId: string
  status: GateStatus
  objectKind: GateVerdict['objectKind']
  objectId: string
  stage: GateStage
  inputTrust?: InputTrust[]
  field?: string
  current?: string
  limit?: string
  remediation?: string
  evidence?: string
  measuredBy?: string
  semantic?: GateVerdict['semantic']
}): GateVerdict {
  const v: GateVerdict = {
    gateId: i.gateId,
    ruleId: i.ruleId,
    status: i.status,
    objectKind: i.objectKind,
    objectId: i.objectId,
    stage: i.stage,
    semantic: i.semantic ?? (i.status === 'block' ? 'F1' : i.status === 'warn' ? 'F4' : 'F1')
  }
  if (i.inputTrust) v.inputTrust = i.inputTrust
  if (i.field) v.field = i.field
  if (i.current !== undefined) v.current = i.current
  if (i.limit !== undefined) v.limit = i.limit
  if (i.remediation) v.remediation = i.remediation
  if (i.evidence) v.evidence = i.evidence
  if (i.measuredBy) v.measuredBy = i.measuredBy
  return v
}
