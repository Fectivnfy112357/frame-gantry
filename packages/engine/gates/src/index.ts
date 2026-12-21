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
export { verifyDelivery } from './post/delivery.ts'
export { verifyRevision } from './mid/revision.ts'
export { worldFrameVerdicts, worldMediaVerdicts, type WorldChecks } from './world-evidence.ts'
import type { FrameStageResult } from '@framegantry/runtime'
import { assertRemediation } from './messages.ts'
import { gatesForStage, stageGateIds, implementedGateIds } from './registry.ts'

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
}

export interface GateContext {
  worldChecks?: import('./world-evidence.ts').WorldChecks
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
  fontError?: string
  themeViolations?: Array<{ instance: string; token: string }>
  projectSamples?: ReadonlyMap<string, import('@framegantry/validator').ProjectColorSample>
  regionStats?: Array<{
    key: string
    worstFrame: number
    worstRatio: number
    worstMeanDelta: number
    framesJudged: number
    minMeanLuma: number
    /**区域内存在非黑像素的帧数（effect 区判据的唯一取数处） */
    framesWithContent?: number
    /** 区域内单像素最大亮度（0–255） */
    maxPixelLuma?: number
  }>
  /** 发布核对只需本次退出与环境记录，避免保留整段日志和帧表。 */
  capture?: Pick<FrameStageResult, 'renderEnv' | 'exitCode' | 'signal' | 'killed' | 'authoringDegraded'> & {
    frameCount: number
    variantSelections?: RenderFingerprint['variantSelections']
  }
  fingerprint?: Partial<RenderFingerprint>
  /** 发布审计对照实际激活的检查集合，不改写待核对计划本身。 */
  requiredGateIds?: GateId[]
  renderMeta?: RenderMetaEvent[]
  faultInjection?: { dropFlags: string[] }
  root: string
  toolchainRoot?: string
  /** Optional component/theme directory from the installed SDK package, separate from the project root. */
  packagedComponentRoot?: string
  workDir: string
  overrides: {
    forced: ForcedGate[]
    waivers: Waiver[]
    envDrift: boolean
  }
  slotsByPath?: Record<string, Record<string, unknown>>
  componentDirs?: Record<string, string>
  argv?: string[]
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
    diffRms?: number
  }>
  compareFrameHashes?: string[]
  /**组件入库 的发布审计输入（缺项由各子判据如实报 needs-evidence） */
  publish?: import('@framegantry/schema').PublishAudit
  quality?: import('@framegantry/schema').ProjectQuality
  seedReads?: Array<{ path: string; seed: number }>
  loadedModules?: Array<{ src: string; digest: string }>
  /**D 类：override 的 reason（缺 → G29/OVERRIDE-NO-REASON 记录项） */
  themeOverrideReasons?: Record<string, string>
  /**浏览器升级：--candidate-version 模式产出的候选版本报告（缺 = 未触发升级流程） */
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
 * 执行框架：段内串行、不短路；跨段短路由调用方控制；无重试；每条记 durationMs。
 * 汇总阶段做两件机械检查：
 *  1) status==='pass' 且 inputTrust 含 'S' 时必须存在同 ruleId 前缀的 B 类复核，否则降 needs-evidence（UT-GATE-03）
 *  2) block 必须有可执行 remediation（UT-GATE-04）
 */
export async function runGates(stage: GateStage, ctx: GateContext): Promise<GateVerdict[]> {
  const gates = gatesForStage(stage)
  const out: GateVerdict[] = []

  for (const g of gates) {
    const started = Date.now()
    // 段内先跑的门必须对后跑的门可见（否则 交付证据 会把同段已实现的 G25/主题隔离 误报成「跳门」）。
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
        applyFailureHint(ctx, v)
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
        evidence: 'doc/quality/evidence.md',
        stage,
        durationMs: Date.now() - started,
        semantic: 'F1'
      })
    }
  }
  //跳过必须产出 not-implemented 并进报告，不得缺席。
  // 本段应跑但没有任何实现的 gateId 在这里合成一条，使 gatesExecuted 与 plan.gates 可比。
  const implemented = implementedGateIds(stage)
  for (const id of stageGateIds(stage)) {
    if (implemented.has(id)) continue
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
      evidence: 'doc/quality/evidence.md#' + id,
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
    (p) => p.ruleId.split('/')[0] === prefix && (p.inputTrust ?? []).includes(B_TRUST) && p.status === 'pass'
  )
  if (hasBCross) return v
  return {
    ...v,
    status: 'needs-evidence' as GateStatus,
    current: (v.current ?? '') + ' (S-only, no B cross-check)',
    limit: 'a B-class cross-check with the same ruleId prefix',
    remediation: 'run the B-class recomputation for ' + prefix + ' or record the gap in forcedGates',
    evidence: 'doc/quality/evidence.md#' + prefix,
    semantic: 'F2'
  }
}

export * from './messages.ts'
export * from './registry.ts'
export * from './thresholds-policy.ts'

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

export function applyFailureHint(ctx: GateContext, v: GateVerdict) {
  if (v.status !== 'pass') {
    const owner = ctx.plan.components.find(
      (c) => c.instancePath === v.objectId || c.id + '@' + c.version === v.objectId || c.id === v.objectId
    )
    const hints = owner && ctx.manifestSet.get(owner.id + '@' + owner.version)?.failureHints
    const hint = hints?.[v.ruleId] ?? hints?.[v.gateId]
    if (hint) v.remediation = [v.remediation, hint].filter(Boolean).join(' — ')
  }
  return v
}
