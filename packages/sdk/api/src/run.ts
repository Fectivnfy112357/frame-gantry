import { mkdirSync, writeFileSync, existsSync, readFileSync, linkSync, copyFileSync, rmSync } from 'node:fs'
import { execFileSync } from 'node:child_process'
import { join, relative } from 'node:path'
import { cpus, release, hostname } from 'node:os'
import { digestOf, compareFingerprints, fingerprintPlanDigest, collectVariantSelections } from '@framegantry/schema'
import type { GateVerdict, GateId, Entry, RenderFingerprint, GateStage } from '@framegantry/schema'
import { runGates, stageGateIds, implementedGateIds, notImplementedVerdicts, gatesForEntry } from '@framegantry/gates'
import { scanSequence, openFrameSource, validateOutput } from '@framegantry/validator'
import type { RegionSpec } from '@framegantry/validator'
import { gradeLayersAndComposite, postprocess, toolVersion } from '@framegantry/postprocess'
import { resolveTheme, supersampleEnabled } from '@framegantry/compiler'
import { assertGradeBindingConsistency, gradeChainOf, lutToCube, readGradeChain } from '@framegantry/compiler'
import { readLayerCaptureBinding } from '@framegantry/schema/internal/layers'
import type { CaptureLayerId } from '@framegantry/schema/internal/layers'
import { authoring } from '@framegantry/authoring'
import { compilePlayDocuments } from '@framegantry/scene3d'
import type { PlayBakeResult } from '@framegantry/scene3d'
import { probePage, buildHyperframesArgv, LOCKED_VERSIONS, CAPTURE_BROWSER, parseRawCalls } from '@framegantry/runtime'
import type { RequiredFlag } from '@framegantry/runtime'
import { compile } from './compile.ts'
import { renderArtifact } from '@framegantry/runtime'
import { encodeFrames } from '@framegantry/postprocess'
import {
  deriveStallGapMs,
  parseFrameRange,
  planSegments,
  scanFrames,
  scanFrameFiles,
  segmentsJsonPath
} from '@framegantry/runtime'
import type { SegmentPlanEntry } from '@framegantry/runtime'
import { partitionBlocks } from './blocks.ts'
import { resolveRawCalls } from './raw-calls.ts'
import { computeGitBaseline } from './git-baseline.ts'
import { RefuseError } from '@framegantry/schema'
import { BASELINE_ID_RE, readBaselineStore, writeBaselineStore } from './baseline.ts'
import type { CandidateProbeReport, ProbeReport } from '@framegantry/schema'
import { loadTheme } from './theme-load.ts'
import { fileURLToPath } from 'node:url'
import { buildEvidenceIndex } from './evidence.ts'
import { buildDeliveryPackage } from './deliver.ts'

export interface RunOptions {
  root: string
  outDir: string
  entry: Entry
  workers: number
  envDrift: boolean
  stallGapMs?: number
  totalTimeoutMs?: number
  /**
   * B2：`--range` 的原始写法（`12` / `a:b` / `a:`）。在 run() 内按**计划**的
   * durationFrames 解析——CLI 层拿不到归一化后的时长，提前解析会在秒/帧上分叉。
   */
  rangeText?: string
  /** B2：`--segments` 的原始写法（逗号分隔的区间，有序不重叠） */
  segmentsText?: string
  /** B8：采集后端；只影响 alpha 预算适用性与报告字段，不改像素 */
  captureBackend?: 'alpha' | 'opaque'
  /** B8：alpha 帧数预算（单段超过就切段）；缺省 = 不按预算切 */
  frameBudget?: number
  selfCompare?: boolean
  lintStub?: boolean
  faults?: string[]
  dropFlags?: string[]
  forced?: Array<{ gateId: GateId; reason: string; operator: string }>
  waivers?: Array<{ subject: string; approver: string; expiresAtVersion: string; gateId: GateId; ruleId: string }>
  skipProbe?: boolean
  reproStrategy?: 'self-compare' | 'registered-baseline' | 'none'
  format?: 'png-sequence' | 'mp4'
  /** §4.3 G24 严格模式（调用者声明；受 spec:sync 约束，RenderPlan/Project 均不加字段） */
  strictIsolation?: boolean
  /**
   * QP3-04 的内部启用链（**没有 CLI 开关、没有公开动词**）：给了就编译出子帧页，
   * 并按曝光计划逐时刻采样、预乘累加，最终帧取累加结果。缺省无 = 一次都不跑。
   * 授权位仍由 `exposureCapturePlan` 判定，未授权直接拒绝。
   */
  motionBlur?: { samples: number; shutter?: number; authorized: boolean }
  /** 调用者提供的服务器访问日志路径（缺省 <outDir>/access.log） */
  accessLogPath?: string
  /** G25④ 的跨主题契约报告路径（缺省 components/registry/contract-tests.json） */
  contractTestsPath?: string
  /** LINT-THEME-* 的登记例外（缺省 components/registry/lint-waivers.json） */
  lintWaiversPath?: string
  /** themeOverrides 的可选 reason 表（内联 `{value, reason}` 优先） */
  overrideReasonsPath?: string
  /** M2：项目调用者声明的静止区间；只豁免完整落在区间内的重复帧 run，不改变 Project 契约或默认阈值。 */
  staticIntervals?: Array<{ startFrame: number; endFrame: number; reason: string }>
  /** G27 的回归报告路径（缺省 components/registry/regression-report.json） */
  regressionReportPath?: string
  /** 把本次运行登记为 G22 的指纹基线：baseline/<id>/ */
  registerBaseline?: string
  /** 使用已登记的指纹基线（自动切到 registered-baseline 复渲口径） */
  baselineId?: string
  /** 项目级自定义组件根（受控入口，见 registry loader 的 resolveComponentRoots） */
  componentRoots?: readonly string[]
  /** 项目级自定义原语模块（受控入口，见 compiler 的 resolvePrimitiveModules） */
  primitiveModules?: readonly string[]
  /** §4.3 G28：候选 Chrome 版本（把 G11b 的期望值临时替换为该值，并产出候选报告） */
  candidateVersion?: string
  /** 测试/复现用：探针阶段显式关闭 WebGL（GT-G11-07 的复现通道） */
  probeNoWebgl?: boolean
  /** 测试/复现用：探针阶段只保留 WebGL1（GT-G11-07b 的复现通道） */
  probeWebgl1Only?: boolean
  /**
   * authoring 通道（D5/D6）：资产文档、页面侧降级记录与编译调用方给出的 PlayDoc 粒子请求。
   * 文档仍不进入 Project/RenderPlan；普通文档只参与 V 集合，kind=play 的文档会在编译前校验并装配。
   */
  authoring?: {
    documents?: ReadonlyArray<{
      kind: string
      id?: string
      variants?: Record<string, { options: string[]; select?: string }>
    }>
    /** 按 PlayDoc id 归属的实际粒子请求；未列出的 PlayDoc 本次请求数为 0。 */
    particleRequests?: ReadonlyArray<{ playDocId: string; id?: string; count: number }>
    /** 页面通道解析出来的降级记录（runtime 的 authoringDegraded；缺省 []） */
    degraded?: Array<{
      node: string
      level: 'L0' | 'L1' | 'L2'
      reason: string
      errorBound?: number
      storageMode?: 'baked' | 'keyframes'
    }>
  }
}

export interface RunOutcome {
  entry: Entry
  plan: unknown
  verdicts: GateVerdict[]
  exitCode: number
  fingerprint?: RenderFingerprint
  framesCount?: number
  reportPath?: string
  manifestPath?: string
  /** 编译期装配出的 PlayDoc spawn 表与粒子预算读数；无 PlayDoc 时省略。 */
  playBakes?: PlayBakeResult[]
  /** --register-baseline 写出的基线目录（相对仓库根） */
  baselineRegistered?: string
  /** S10 交付包目录（只有 full 入口 + 有帧产物时才生成） */
  deliveryPath?: string
}

const EXIT = { qualified: 0, block: 10, refuse: 11, unverified: 12, internal: 13, usage: 20 }

/** 产品入口的可选审计输入：显式路径优先，其次仓库内约定路径；都没有 → undefined（门自己报 needs-evidence）。 */
function loadOptionalJson<T>(root: string, explicit: string | undefined, fallbackRel: string): T | undefined {
  const candidates = explicit ? [explicit] : [join(root, fallbackRel)]
  for (const p of candidates) {
    if (!existsSync(p)) continue
    try {
      return JSON.parse(readFileSync(p, 'utf8')) as T
    } catch {
      return undefined
    }
  }
  return undefined
}

function stageGateIdsOf(stages: GateStage[]): GateId[] {
  return [...new Set(stages.flatMap((s) => stageGateIds(s)))]
}

function detectToolVersion(cmd: string, args: string[]): string | null {
  try {
    const out = execFileSync(cmd, args, { encoding: 'utf8', timeout: 5000 })
    const m = out.match(/(\d+\.\d+(?:\.\d+)?)/)
    return m ? (m[1] as string) : null
  } catch {
    return null
  }
}

const sdkToolchainRoot = fileURLToPath(new URL('../../../../', import.meta.url))

export async function run(input: unknown, opts: RunOptions): Promise<RunOutcome> {
  const playBakes = compilePlayDocuments(opts.authoring?.documents ?? [], opts.authoring?.particleRequests ?? [])
  const playBakeOutput = playBakes.length > 0 ? { playBakes } : {}
  mkdirSync(opts.outDir, { recursive: true })
  const startedAt = new Date().toISOString()
  const stages: RunManifestStage[] = []
  const mark = (stage: RunManifestStage['stage'], t0: number) =>
    stages.push({ stage, startedAt: new Date(t0).toISOString(), durationMs: Date.now() - t0 })

  const gates = gatesForEntry(opts.entry)
  // 项目里显式写过的阈值键（normalize 会把默认值铺满 plan.thresholds，报告必须能区分两者）
  const explicitThresholdKeys = Object.keys(
    (input as { thresholds?: Record<string, unknown> } | null)?.thresholds ?? {}
  )
  const framesDir = join(opts.outDir, 'frames')

  // §3.7 单一产源：这份 argv 同时用于 G11c 断言与真实 spawn，不允许两处各建一份。
  const argv = buildHyperframesArgv({
    compositionFile: join(opts.outDir, 'index.html'),
    outDir: framesDir,
    fps: 0, // 占位，下面用真实 plan 重建
    compositionWidth: 0,
    compositionHeight: 0,
    workers: opts.workers,
    envDrift: opts.envDrift
  })
  void argv

  const tCompile = Date.now()
  const effectiveRepro = opts.baselineId ? 'registered-baseline' : opts.reproStrategy
  if (opts.baselineId && !BASELINE_ID_RE.test(opts.baselineId))
    throw new Error('E_BASELINE_ID: invalid baseline id ' + opts.baselineId)
  if (opts.registerBaseline && !BASELINE_ID_RE.test(opts.registerBaseline))
    throw new Error('E_BASELINE_ID: invalid baseline id ' + opts.registerBaseline)
  const c = await compile(input, {
    ...(opts.motionBlur ? { subframe: true } : {}),
    root: opts.root,
    outDir: opts.outDir,
    envDrift: opts.envDrift,
    entry: opts.entry,
    gates,
    ...(effectiveRepro ? { reproStrategy: effectiveRepro } : {}),
    ...(opts.faults ? { faults: opts.faults as never } : {}),
    ...(opts.lintStub ? { lintStub: true } : {}),
    ...(opts.forced ? { forced: opts.forced } : {}),
    ...(opts.waivers ? { waivers: opts.waivers } : {}),
    workers: opts.workers,
    ...(opts.dropFlags ? { dropFlags: opts.dropFlags } : {}),
    ...(opts.componentRoots && opts.componentRoots.length > 0 ? { componentRoots: opts.componentRoots } : {}),
    ...(opts.primitiveModules && opts.primitiveModules.length > 0 ? { primitiveModules: opts.primitiveModules } : {})
  })
  mark('S4', tCompile)

  const verdicts: GateVerdict[] = [...c.verdictsA, ...c.verdictsB]
  writeFileSync(join(opts.outDir, 'plan.json'), JSON.stringify(c.plan, null, 2) + '\n')
  // §3.11 留痕：G1/G2 的 evidence 指向调用者输入，落一份补齐默认值后的 project.json 让引用可回放
  writeFileSync(join(opts.outDir, 'project.json'), JSON.stringify(c.project, null, 2) + '\n')

  // 真实 argv：与 G11c 判的是同一份（compile 内部用同一个 builder 生成并交给 B 段）
  const realArgv = buildHyperframesArgv({
    compositionFile: c.artifact.entry,
    outDir: framesDir,
    fps: c.plan.fps,
    compositionWidth: c.plan.compositionWidth,
    compositionHeight: c.plan.compositionHeight,
    workers: opts.workers,
    envDrift: opts.envDrift,
    ...(opts.dropFlags && opts.dropFlags.length
      ? { faultInjection: { dropFlags: opts.dropFlags as RequiredFlag[] } }
      : {})
  })
  if (JSON.stringify(realArgv) !== JSON.stringify(c.argv)) {
    // 单一产源被破坏时不能静默：直接失败，避免「判的 argv ≠ 跑的 argv」
    throw new Error('E_ARGV_SOURCE_SPLIT: G11c argv 与 render argv 不一致')
  }

  const baseOverrides = {
    forced: opts.forced ?? [],
    waivers: opts.waivers ?? [],
    envDrift: opts.envDrift,
    ...(opts.strictIsolation ? { strictIsolation: true } : {})
  }

  if (opts.entry === 'declare') {
    const code = exitCodeFor(verdicts, false)
    const runId = digestOf([opts.outDir, startedAt]).slice(0, 16)
    const manifestPath = writeManifest(opts, runId, startedAt, 'declare', stages, verdicts, [], {})
    return { ...playBakeOutput, entry: 'declare', plan: c.plan, verdicts, exitCode: code, manifestPath }
  }

  const forcedIds = new Set((opts.forced ?? []).map((f) => f.gateId))
  // B3：两类 block 分开判。硬错误不出帧；可构造候选照常出片（status 记 unverified）。
  const blockParts = partitionBlocks(verdicts, forcedIds)
  const aBlocked = verdicts.some((v) => v.status === 'block' && !forcedIds.has(v.gateId))
  const skippedByBlock: GateId[] = []
  const skipStages = (from: GateStage[]) => {
    for (const id of stageGateIdsOf(from)) if (!skippedByBlock.includes(id)) skippedByBlock.push(id)
  }

  if (blockParts.hard.length > 0) {
    skipStages(['B', 'C', 'M', 'P'])
  } else if (blockParts.constructible.length > 0) {
    // 可构造候选：B（argv/环境）与 C（就绪探针）不再有意义，M/P 仍要跑，
    // 因为「出片了但不可交付」的证据正是帧与校验报告本身。
    skipStages(['B', 'C'])
  }

  // B2：分段计划。range/segments 在拿到计划时长之后才解析（帧号依赖 durationFrames）。
  const parsedRanges =
    opts.segmentsText !== undefined
      ? opts.segmentsText
          .split(',')
          .map((t) => t.trim())
          .filter((t) => t.length > 0)
          .map((t) => parseFrameRange(t, c.plan.durationFrames))
      : opts.rangeText !== undefined
        ? [parseFrameRange(opts.rangeText, c.plan.durationFrames)]
        : undefined
  const alphaBudget =
    opts.captureBackend === 'opaque' || opts.frameBudget === undefined || opts.frameBudget <= 0
      ? undefined
      : opts.frameBudget
  const segmentPlan: SegmentPlanEntry[] = planSegments(c.plan, parsedRanges, {
    ...(opts.rangeText !== undefined && opts.segmentsText === undefined ? { partial: true } : {}),
    ...(alphaBudget !== undefined ? { frameBudget: alphaBudget } : {})
  })
  // 只渲了一个片段（--range 且没铺满整片）：整片判据（G14 帧数/G17 完整性）在这里没有意义，
  // 如实跳过并留痕，而不是让它们报一个「帧数不对」的假阻断。
  const partialRender =
    segmentPlan.length === 1 &&
    ((segmentPlan[0] as SegmentPlanEntry).start > 0 ||
      (segmentPlan[0] as SegmentPlanEntry).end < c.plan.durationFrames - 1)
  const stallGapDerived = deriveStallGapMs({
    segmentFrames: Math.max(...segmentPlan.map((s) => s.frames)),
    fps: c.plan.fps
  })
  /**
   * EXT-04：分层捕获绑定（只在编译期声明了层组作用域时存在）。
   * 层组调色在编码期生效，所以非 mp4 输出时明确拒绝——不产出「声明了却没生效」的帧序列。
   */
  // 同一用途的声明只解一次：编译期已解算并挂在产物上。
  // 有分层绑定时**必须**校验产物上的原链，不能用回算掩盖「链没附上」；
  // 无绑定时才按现行需要回算（用于 film/scene 臂）。
  const attachedChain = readGradeChain(c.artifact)
  const layerBinding = readLayerCaptureBinding(c.artifact)
  if (layerBinding && !attachedChain)
    throw new RefuseError('E_GRADE_LAYERS_CHAIN_MISSING', {
      what: '产物带分层捕获绑定，却没有附上作用链',
      why: '没有原链就无法证明这些层与声明的对应关系；回算会掩盖产物缺链，按无调色继续会静默丢掉声明',
      alternatives: ['用 compile/compileAssembly 重新产出产物']
    })
  const gradeChain = attachedChain ?? gradeChainOf(c.artifact, c.plan, (id) => c.resolved.componentDirs.get(id))
  // 链与绑定必须同时成立或同时缺席：一份有一份无时不能静默走无调色路径。
  assertGradeBindingConsistency(gradeChain, layerBinding)
  if (gradeChain.layers.length > 0 && (opts.entry === 'render' || opts.entry === 'full') && opts.format !== 'mp4')
    throw new RefuseError('E_GRADE_LAYERS_REQUIRE_ENCODE', {
      what: '层组作用域调色（EXT-04）只接编码路径，本次输出是 png-sequence',
      why: '分层调色与按序合成发生在编码期；帧序列出口会给出一份「声明了却没生效」的帧，不能静默通过',
      alternatives: ['改用 --format=mp4', '去掉 LUT 资产的 layers 声明（1.1.0）后按整片/场景口径使用']
    })

  /** G28 候选报告：C 段先用探针构造（G11b 需要「期望版本」），渲染后再补齐 flags/captureMode */
  const buildCandidateProbe = (
    p: ProbeReport | undefined,
    renderEnv?: { chromeFlagsBackend: string[]; flagsSource: string; captureModeActual: string; chromeVersion: string }
  ): CandidateProbeReport => ({
    candidateVersion: opts.candidateVersion as string,
    capturedAt: new Date().toISOString(),
    chromeVersion: p?.chromeVersion ?? renderEnv?.chromeVersion ?? 'unknown',
    probeAvailable: p !== undefined,
    webglContextCreated: p?.webglContextCreated === true,
    chromeFlagsBackend: renderEnv?.chromeFlagsBackend ?? [],
    flagsSource: (renderEnv?.flagsSource as 'host-log' | 'none' | undefined) ?? 'none',
    captureModeActual:
      (renderEnv?.captureModeActual as 'beginframe' | 'screenshot' | 'unknown' | undefined) ?? 'unknown',
    timeline: 'browser-supported',
    ...(p ? { probe: p } : {})
  })

  let probe
  if (!aBlocked && !partialRender && !opts.skipProbe) {
    const tProbe = Date.now()
    try {
      const theme = loadTheme(opts.root, c.project.theme.base, sdkToolchainRoot)
      probe = await probePage({
        indexHtml: c.artifact.entry,
        readinessTimeoutMs: c.project.thresholds.readinessTimeoutMs,
        families: (theme?.fonts ?? []).map((f) => f.family),
        requiresThree: c.plan.envRequirement.requiresThree,
        ...(opts.probeNoWebgl ? { disableWebgl: true } : {}),
        ...(opts.probeWebgl1Only ? { disableWebgl2: true } : {})
      })
    } catch {
      probe = undefined
    }
    mark('S5', tProbe)
    if (probe) {
      const path = join(opts.outDir, 'probe/report.json')
      mkdirSync(join(opts.outDir, 'probe'), { recursive: true })
      writeFileSync(path, JSON.stringify(probe, null, 2) + '\n')
    }
  }
  const candidateProbeEarly = opts.candidateVersion ? buildCandidateProbe(probe) : undefined
  if (!aBlocked && !partialRender) {
    const verdictsC = await runGates('C', {
      stage: 'C',
      plan: c.plan,
      project: c.project,
      manifestSet: c.resolved.manifests,
      artifact: c.artifact,
      root: opts.root,
      packagedComponentRoot: join(sdkToolchainRoot, 'components'),
      workDir: opts.outDir,
      overrides: baseOverrides,
      ...(probe ? { probe } : {}),
      ...(candidateProbeEarly ? { candidateProbe: candidateProbeEarly } : {})
    } as never)
    verdicts.push(...verdictsC)
  }

  if (opts.entry === 'preflight' || opts.entry === 'probe') {
    const code = exitCodeFor(verdicts, false)
    const runId = digestOf([opts.outDir, startedAt]).slice(0, 16)
    const manifestPath = writeManifest(opts, runId, startedAt, opts.entry, stages, verdicts, [], {})
    return { ...playBakeOutput, entry: opts.entry, plan: c.plan, verdicts, exitCode: code, manifestPath }
  }

  let first: Awaited<ReturnType<typeof renderArtifact>>['first'] | undefined
  let secondHashes: string[] | undefined
  let secondRun: Awaited<ReturnType<typeof renderArtifact>>['second'] | undefined
  /** B7：分段明细（未编码态），segments.json 的帧侧来源 */
  let segmentOutcomes: Awaited<ReturnType<typeof renderArtifact>>['segments'] = []
  /** QP3-04：曝光采样产物（默认无）。给了才可能非 undefined——没有任何 CLI 开关会打开它。 */
  let exposureOutput: Awaited<ReturnType<typeof renderArtifact>>['exposure']
  /** B7：分段编码报告（编码态），segments.json 的成片侧来源 */
  let encodedSegments: Array<{ index: number; file: string | null; frames: number }> | undefined
  if (partialRender) skipStages(['M', 'P'])
  if (blockParts.hard.length === 0) {
    const tRender = Date.now()
    const rendered = await renderArtifact(c.artifact, c.plan, {
      root: opts.root,
      outDir: opts.outDir,
      workers: opts.workers,
      envDrift: opts.envDrift,
      argv: realArgv,
      segments: segmentPlan,
      // 分段 argv 与整片 argv 同源：都来自 buildHyperframesArgv，只换区间
      buildArgv: (range) =>
        buildHyperframesArgv({
          compositionFile: c.artifact.entry,
          outDir: framesDir,
          fps: c.plan.fps,
          compositionWidth: c.plan.compositionWidth,
          compositionHeight: c.plan.compositionHeight,
          workers: opts.workers,
          envDrift: opts.envDrift,
          range
        }),
      derivedStallGapMs: stallGapDerived.stallGapMs,
      // EXT-04 分层捕获：产物绑定了层组作用域时，每段按层各抓一遍。
      // 分层页的 argv 仍由 buildHyperframesArgv 产出（只换 --composition=），不另拼参数。
      ...(layerBinding
        ? {
            layerCapture: true,
            buildLayerArgv: (layer: CaptureLayerId, range?: { startFrame: number; endFrame: number }) => {
              const entry = layerBinding.entries[layer]
              if (!entry) throw new Error('E_LAYER_PAGE_UNBOUND: ' + layer)
              return buildHyperframesArgv({
                compositionFile: entry.file,
                outDir: framesDir,
                fps: c.plan.fps,
                compositionWidth: c.plan.compositionWidth,
                compositionHeight: c.plan.compositionHeight,
                workers: opts.workers,
                envDrift: opts.envDrift,
                ...(range ? { range } : {})
              })
            }
          }
        : {}),
      ...(opts.captureBackend ? { captureBackend: opts.captureBackend } : {}),
      ...(opts.stallGapMs !== undefined ? { stallGapMs: opts.stallGapMs } : {}),
      ...(opts.totalTimeoutMs !== undefined ? { totalTimeoutMs: opts.totalTimeoutMs } : {}),
      ...(opts.registerBaseline
        ? { selfCompare: opts.selfCompare ?? true }
        : opts.selfCompare !== undefined
          ? { selfCompare: opts.selfCompare }
          : {}),
      ...(opts.faults ? { faults: opts.faults } : {}),
      ...(opts.accessLogPath ? { requestsLogPath: opts.accessLogPath } : {}),
      // QP3-04：内部运动模糊链——采样数/快门只由调用方给，这里不造默认预算；
      // 镜头边界取整片（分段时 runtime 会明确拒绝，不猜窗口）。
      ...(opts.motionBlur
        ? {
            exposure: {
              samples: opts.motionBlur.samples,
              shutter: opts.motionBlur.shutter ?? 0.5,
              authorized: opts.motionBlur.authorized,
              shot: { start: 0, end: c.plan.durationFrames - 1 }
            }
          }
        : {})
    })
    first = rendered.first
    secondHashes = rendered.secondHashes
    secondRun = rendered.second
    segmentOutcomes = rendered.segments
    exposureOutput = rendered.exposure
    mark('S6', tRender)

    // B2：只渲一个片段时，整片判据（G14 帧数 / G17 完整性 / G19 切点）的输入本就不完整，
    // 如实跳过并留痕，不让它们报一个「帧数不对」的假阻断。
    if (partialRender) skipStages(['M', 'P'])

    const verdictsM = partialRender
      ? []
      : await runGates('M', {
          stage: 'M',
          plan: c.plan,
          project: c.project,
          manifestSet: c.resolved.manifests,
          artifact: c.artifact,
          frameStage: first,
          renderMeta: first.metaEvents,
          ...(first.themeViolations ? { themeViolations: first.themeViolations } : {}),
          root: opts.root,
          packagedComponentRoot: join(sdkToolchainRoot, 'components'),
          workDir: opts.outDir,
          overrides: baseOverrides,
          argv: realArgv
        } as never)
    verdicts.push(...verdictsM)

    const mBlocked = verdictsM.some((v) => v.status === 'block')
    if (mBlocked) skipStages(['P'])
  }

  // §2.5 X 类：ctx.raw 计数落在渲染日志里；没有通道标记 → null（不得当 0）。
  const renderLogText = first && existsSync(first.renderLog.path) ? readFileSync(first.renderLog.path, 'utf8') : ''
  const rawSamples = first ? parseRawCalls(renderLogText) : null
  const rawCalls = rawSamples === null ? null : resolveRawCalls(rawSamples, c.sourceMaps, opts.root)

  // PUB 段的可选审计输入（产品入口：显式路径 > 仓库约定路径 > 缺失→门自报 needs-evidence）
  const contractTests = loadOptionalJson<import('@framegantry/schema').ContractTestReport[]>(
    opts.root,
    opts.contractTestsPath,
    'components/registry/contract-tests.json'
  )
  const lintWaivers = loadOptionalJson<
    Array<{ ruleId: string; file: string; line: number; subject: string; approver: string; expiresAtVersion: string }>
  >(opts.root, opts.lintWaiversPath, 'components/registry/lint-waivers.json')
  const overrideReasons = loadOptionalJson<Record<string, string>>(
    opts.root,
    opts.overrideReasonsPath,
    'components/registry/override-reasons.json'
  )
  const inlineOverrideReasons = Object.fromEntries(
    Object.entries(c.project.theme.overrides ?? {}).flatMap(([name, override]) =>
      typeof override === 'string' ? [] : [[name, override.reason]]
    )
  ) as Record<string, string>
  const allOverrideReasons = { ...(overrideReasons ?? {}), ...inlineOverrideReasons }
  const regressionReport = loadOptionalJson<import('@framegantry/schema').RegressionReport>(
    opts.root,
    opts.regressionReportPath,
    'components/registry/regression-report.json'
  )
  // G28：候选版本报告落盘（渲染后的 flags/captureMode 才是实测值）
  let candidateProbe: CandidateProbeReport | undefined
  if (opts.candidateVersion) {
    candidateProbe = buildCandidateProbe(probe, first?.renderEnv)
    mkdirSync(join(opts.outDir, 'g28'), { recursive: true })
    writeFileSync(join(opts.outDir, 'g28/candidate-probe.json'), JSON.stringify(candidateProbe, null, 2) + '\n')
  }

  const gitBaseline = computeGitBaseline(opts.root)
  const storedBaseline = opts.baselineId ? readBaselineStore(opts.root, opts.baselineId) : null
  if (rawCalls) writeFileSync(join(opts.outDir, 'raw-calls.json'), JSON.stringify(rawCalls, null, 2) + '\n')

  // --register-baseline 需要用到块内的指纹与帧哈希：先留出外层的引用
  let firstFpForBaseline: RenderFingerprint | undefined
  let secondFpForBaseline: RenderFingerprint | undefined
  let firstHashesForBaseline: string[] | undefined

  let frameStats: Awaited<ReturnType<typeof scanSequence>>['frames'] | undefined
  /**
   * EXT-04：**最终画面**帧的身份（分层调色 + 按序合成之后）。
   * 与捕获帧 `first.frames` 分开保留：门禁/指纹仍按冻结口径读捕获帧；
   * 交付包与编码后的输出检查必须读这里，不能拿捕获帧冒充合成帧。
   */
  let finalFrames: { dir: string; count: number; sha256: string[] } | undefined
  // QP3-04：曝光采样一旦跑过，**最终画面**就是累加后的帧（捕获帧 first 仍是普通捕获那一次，
  // 凭据、日志、门禁输入都读它）。这里按与合成帧同一口径取身份：目录 + 扫描出的逐帧哈希。
  if (exposureOutput) {
    const scannedExposure = scanFrames(exposureOutput.dir)
    finalFrames = {
      dir: exposureOutput.dir,
      count: scannedExposure.count,
      sha256: scannedExposure.frameFileSha256 ?? []
    }
  }
  let media:
    | {
        path: string
        probe: Awaited<ReturnType<typeof postprocess>>['probe']
        audio: Awaited<ReturnType<typeof postprocess>>['audio']
      }
    | undefined
  if (
    first &&
    !partialRender &&
    !verdicts.some((v) => v.stage === 'M' && v.status === 'block' && !forcedIds.has(v.gateId))
  ) {
    const tScan = Date.now()
    // 采样区规格（solid 才有期望色；ramp/palette 由 validator 记 incomplete，G20 记 needs-threshold）
    const themeRaw = loadTheme(opts.root, c.project.theme.base, sdkToolchainRoot)
    const tokens = themeRaw ? resolveTheme(themeRaw, c.project.theme.overrides).tokens : {}
    const regions: RegionSpec[] = []
    for (const comp of c.plan.components) {
      const m = c.resolved.manifests.get(comp.id + '@' + comp.version)
      for (const r of m?.acceptance.colorDeviation?.sampleRegions ?? []) {
        const expect = r.expect
        if (!expect) continue
        const key = comp.id + '@' + comp.version + '#' + r.id
        const base = {
          key,
          rect: r.rect,
          startFrame: comp.startFrame,
          endFrame: comp.endFrame,
          frames: r.frames
        }
        if (expect.kind === 'effect') {
          // §10.2：效果区也要进区域统计——否则「区域内有没有非黑像素」没有取数处。
          // 效果区不判色差，所以 expectRgb=null、maxDelta 不参与。
          regions.push({ ...base, expectRgb: null, maxDelta: 0 })
          continue
        }
        if (expect.kind !== 'solid') continue
        const rgb = tokenToRgb(tokens, expect.token)
        if (!rgb) continue
        regions.push({ ...base, expectRgb: rgb, maxDelta: c.project.thresholds.colorMaxDelta ?? 6 })
      }
    }
    const src = openFrameSource(framesDir)
    const scan = scanSequence(src.consume(), { regions, ndjsonPath: join(opts.outDir, 'validate-scan.ndjson') })
    frameStats = scan.frames
    mark('S7', tScan)

    // mp4：L6 后处理 + 解码复测（G17/G21 的输入）
    if (opts.format === 'mp4') {
      const tPost = Date.now()
      const audioTracks = c.project.audio ?? []
      const audioTrack = audioTracks[0]
      const audioPath = audioTrack ? join(opts.root, audioTrack.src) : null
      // 多轨：走音频原语（cue/节拍/增益包络）拼成的混音图；单轨保持旧路径不变。
      const mixTracks =
        audioTracks.length > 1
          ? audioTracks.map((a) => ({
              src: join(opts.root, a.src),
              startSeconds: a.startSeconds,
              durationSeconds: a.durationSeconds,
              ...(a.gain === undefined ? {} : { gain: a.gain })
            }))
          : undefined
      const outFile = join(opts.outDir, 'out.mp4')
      // EXT-04：作用链只解一次（上面已读/算过），这里用同一份。
      const chain = gradeChain
      // 全片臂：计划里声明了 film 作用域的 LUT 才生效（含显示参考层，声明时已显式承认）。
      const filmGrade = chain.film
      let gradeCube: string | null = null
      if (filmGrade) {
        gradeCube = join(opts.outDir, 'grade.cube')
        writeFileSync(gradeCube, lutToCube(filmGrade.lut))
      }
      // 层组臂：每条层组声明一个 .cube；同一层最多被一条非恒等 LUT 碰到（解算期已判）。
      const layerGradeCubes = new Map<CaptureLayerId, string>()
      for (const decl of chain.layers) {
        const cubeFile = join(opts.outDir, 'grade.layer-' + decl.layers.join('+') + '.cube')
        writeFileSync(cubeFile, lutToCube(decl.lut))
        for (const id of decl.layers) layerGradeCubes.set(id, cubeFile)
      }
      // 合成输入：顺序取绑定（即宿主 z 序），不按「谁先被传进来」。
      const compositeLayersOf = (dir: string) =>
        (layerBinding?.layers ?? []).map((id) => ({
          id,
          dir: join(dir, 'layers', id),
          cubeFile: layerGradeCubes.get(id) ?? null
        }))
      try {
        if (segmentPlan.length > 1) {
          // B7 边渲边编：每段已落盘，逐段编码再 concat；nb_frames 自检在 encodeFrames 内，
          // 差一帧就抛错（不产「差一帧也发片」的成片）。
          if (audioTracks.length > 1)
            throw new Error('E_MIX_UNSUPPORTED_SEGMENTED: multi-track mixing is single-segment only')
          // EXT-04 层组臂：逐段调色并合成，再逐段编码；与整片入口同一合成顺序、同一 LUT。
          let segmentsForEncode = segmentOutcomes.map((s) => ({
            index: s.index,
            dir: s.dir,
            startFrame: s.startFrame,
            endFrame: s.endFrame,
            frames: s.frames
          }))
          if (chain.layers.length > 0) {
            if (!layerBinding)
              throw new Error('E_GRADE_LAYERS_UNBOUND: layer-scope grading needs a layer capture binding')
            const compositedSegments: typeof segmentsForEncode = []
            const manifestLayers: Array<{ id: string; dir: string; cubeFile: string | null }> = []
            for (const s of segmentOutcomes) {
              const composited = await gradeLayersAndComposite({
                layers: compositeLayersOf(s.dir),
                fps: c.plan.fps,
                outDir: join(s.dir, 'composited'),
                expectFrames: s.frames
              })
              compositedSegments.push({
                index: s.index,
                dir: composited.outDir,
                startFrame: s.startFrame,
                endFrame: s.endFrame,
                frames: composited.frames
              })
              for (const layer of compositeLayersOf(s.dir))
                manifestLayers.push({ id: layer.id, dir: layer.dir, cubeFile: layer.cubeFile })
            }
            segmentsForEncode = compositedSegments
            // 最终画面：把逐段合成结果按整片编号硬链成一份目录，交付包与输出检查都读它。
            // 编号口径与 runtime 的分段组装一致（段首帧 = 段起点 - 整片起点）。
            const baseFrame = segmentOutcomes[0]?.startFrame ?? 0
            const finalDir = join(framesDir, 'final')
            rmSync(finalDir, { recursive: true, force: true })
            mkdirSync(finalDir, { recursive: true })
            const producedFinal = new Set<string>()
            for (const s of compositedSegments) {
              for (const f of scanFrameFiles(s.dir)) {
                const name = 'frame_' + String(s.startFrame - baseFrame + f.frame).padStart(6, '0') + '.png'
                if (producedFinal.has(name)) throw new Error('E_FINAL_FRAME_COLLISION: ' + name)
                producedFinal.add(name)
                const target = join(finalDir, name)
                try {
                  linkSync(f.path, target)
                } catch {
                  copyFileSync(f.path, target)
                }
              }
            }
            const scannedFinal = scanFrames(finalDir)
            finalFrames = { dir: finalDir, count: scannedFinal.count, sha256: scannedFinal.frameFileSha256 ?? [] }
            if (first.frames.count > 0 && finalFrames.count !== first.frames.count)
              throw new Error(
                'E_FINAL_FRAME_COUNT: composited ' + finalFrames.count + ' frames, captured ' + first.frames.count
              )
            writeFileSync(
              join(opts.outDir, 'grade-layers.json'),
              JSON.stringify(
                {
                  version: 1,
                  order: layerBinding.layers,
                  layers: manifestLayers,
                  segments: compositedSegments.map((s) => ({
                    index: s.index,
                    dir: relative(opts.outDir, s.dir),
                    frames: s.frames
                  })),
                  frames: {
                    dir: relative(opts.outDir, finalFrames.dir),
                    count: finalFrames.count,
                    sha256: finalFrames.sha256
                  },
                  note: 'layers graded separately and recomposited in host z-order; pixel equivalence with a single-pass render is NOT claimed'
                },
                null,
                2
              ) + '\n'
            )
          }
          const film = await encodeFrames({
            fps: c.plan.fps,
            encodeSpec: c.plan.encodeSpec,
            outFile,
            ...(gradeCube ? { grade: { cubeFile: gradeCube } } : {}),
            segments: segmentsForEncode,
            audio: audioPath,
            durationFrames: c.plan.durationFrames,
            target: { lufs: c.project.thresholds.lufs, truePeakDbtp: c.project.thresholds.truePeakDbtp }
          })
          if (film.probe) {
            media = { path: outFile, probe: film.probe, audio: film.audio ?? null }
            writeFileSync(join(opts.outDir, 'probe.json'), JSON.stringify(film.probe, null, 2) + '\n')
            if (film.audio)
              writeFileSync(join(opts.outDir, 'audio-measure.json'), JSON.stringify(film.audio, null, 2) + '\n')
            if (film.audioError) writeFileSync(join(opts.outDir, 'audio-measure-error.txt'), film.audioError + '\n')
          }
          encodedSegments = film.segments
        } else {
          // EXT-04 层组臂（整片/单段）：先按层调色合成，再编码；与分段路径同一顺序与同一 LUT。
          let framesForEncode = exposureOutput?.dir ?? framesDir
          if (chain.layers.length > 0) {
            if (!layerBinding)
              throw new Error('E_GRADE_LAYERS_UNBOUND: layer-scope grading needs a layer capture binding')
            const composited = await gradeLayersAndComposite({
              layers: compositeLayersOf(framesDir),
              fps: c.plan.fps,
              outDir: join(framesDir, 'composited'),
              ...(first.frames.count > 0 ? { expectFrames: first.frames.count } : {})
            })
            framesForEncode = composited.outDir
            const scannedFinal = scanFrames(composited.outDir)
            finalFrames = {
              dir: composited.outDir,
              count: composited.frames,
              sha256: scannedFinal.frameFileSha256 ?? []
            }
            if (first.frames.count > 0 && finalFrames.count !== first.frames.count)
              throw new Error(
                'E_FINAL_FRAME_COUNT: composited ' + finalFrames.count + ' frames, captured ' + first.frames.count
              )
            writeFileSync(
              join(opts.outDir, 'grade-layers.json'),
              JSON.stringify(
                {
                  version: 1,
                  order: layerBinding.layers,
                  layers: compositeLayersOf(framesDir).map((layer) => ({
                    id: layer.id,
                    dir: layer.dir,
                    cubeFile: layer.cubeFile
                  })),
                  composite: { dir: relative(opts.outDir, composited.outDir), frames: composited.frames },
                  frames: {
                    dir: relative(opts.outDir, finalFrames.dir),
                    count: finalFrames.count,
                    sha256: finalFrames.sha256
                  },
                  note: 'layers graded separately and recomposited in host z-order; pixel equivalence with a single-pass render is NOT claimed'
                },
                null,
                2
              ) + '\n'
            )
          }
          const pp = await postprocess({
            framesDir: framesForEncode,
            fps: c.plan.fps,
            audio: audioPath,
            encodeSpec: c.plan.encodeSpec,
            outFile,
            // EXT-04 全片臂在**单段**路径同样生效：分段路径逐段施加、分段之外的整片路径
            // 由这一处施加。漏传会让「声明了全片 LUT」在单段出片时不生效——同一个声明
            // 两种结果。未声明时 gradeCube 为 null，这一项整个不出现，行为与之前一致。
            ...(gradeCube ? { grade: { cubeFile: gradeCube } } : {}),
            ...(mixTracks ? { audioTracks: mixTracks, mixDurationSeconds: c.plan.durationFrames / c.plan.fps } : {}),
            target: { lufs: c.project.thresholds.lufs, truePeakDbtp: c.project.thresholds.truePeakDbtp }
          })
          media = { path: pp.mediaPath, probe: pp.probe, audio: pp.audio }
          writeFileSync(join(opts.outDir, 'probe.json'), JSON.stringify(pp.probe, null, 2) + '\n')
          if (pp.audio) writeFileSync(join(opts.outDir, 'audio-measure.json'), JSON.stringify(pp.audio, null, 2) + '\n')
          if (pp.audioError) writeFileSync(join(opts.outDir, 'audio-measure-error.txt'), pp.audioError + '\n')
        }
      } catch (err) {
        // 工具异常不冒充内容不合格：写进报告由 VAL-SELF-001 归类
        writeFileSync(join(opts.outDir, 'postprocess-error.txt'), String((err as Error).message) + '\n')
      }
      mark('S8', tPost)
    }

    // L7 校验报告（§5.4 完成判据⑤：含 toolVersions 与 thresholdSource）
    const rep =
      secondHashes && first.frames.frameFileSha256
        ? { firstHashes: first.frames.frameFileSha256, secondHashes }
        : undefined
    const report = validateOutput({
      frames: scan.frames,
      regions: scan.regions,
      plan: c.plan,
      manifests: c.resolved.manifests,
      ...(media ? { media: { probe: media.probe, audio: media.audio, encodeSpec: c.plan.encodeSpec } } : {}),
      ...(rep ? { rep } : {}),
      explicitThresholdKeys,
      toolVersions: {
        node: process.version,
        hyperframes: LOCKED_VERSIONS.hyperframes,
        chrome: CAPTURE_BROWSER.version,
        ffmpeg: (await toolVersion('ffmpeg')) ?? 'unknown',
        ffprobe: (await toolVersion('ffprobe')) ?? 'unknown'
      }
    })
    writeFileSync(join(opts.outDir, 'validation-report.json'), JSON.stringify(report, null, 2) + '\n')

    const fingerprintForCompare = buildFingerprint(c, first, [], opts, 'unverified')
    const secondFingerprint = secondRun ? buildFingerprint(c, secondRun, [], opts, 'unverified') : undefined
    // 只在文件字节不等时才需要第二跑的像素 hash（避免每次都多扫一遍）
    let secondPixels: string[] | undefined
    if (
      secondRun &&
      secondHashes &&
      first.frames.frameFileSha256 &&
      secondHashes.some((h, i) => h !== first.frames.frameFileSha256![i])
    ) {
      secondPixels = scanSequence(openFrameSource(join(opts.outDir, 'run-b', 'frames')).consume()).frames.map(
        (f) => f.pixelSha256
      )
    }

    firstFpForBaseline = fingerprintForCompare
    secondFpForBaseline = secondFingerprint
    firstHashesForBaseline = first.frames.frameFileSha256

    const verdictsP = await runGates('P', {
      stage: 'P',
      plan: c.plan,
      project: c.project,
      manifestSet: c.resolved.manifests,
      artifact: c.artifact,
      frameStage: first,
      renderMeta: first.metaEvents,
      frameStats,
      report,
      ...(opts.staticIntervals ? { staticIntervals: opts.staticIntervals } : {}),
      regionStats: scan.regions,
      ...(media ? { media } : {}),
      ...(secondHashes ? { reproSecondRunHashes: secondHashes } : {}),
      ...(secondRun && fingerprintForCompare
        ? { reproFingerprints: { first: fingerprintForCompare, second: secondFingerprint } }
        : {}),
      ...(secondRun && secondPixels ? { reproSecondPixels: secondPixels } : {}),
      ...(first.frames.frameFileSha256 ? { reproFirstPixels: scan.frames.map((f) => f.pixelSha256) } : {}),
      root: opts.root,
      packagedComponentRoot: join(sdkToolchainRoot, 'components'),
      workDir: opts.outDir,
      overrides: baseOverrides,
      rawCalls,
      requests: { available: first.requestsAvailable, server: first.requestsAvailable ? first.requests : null },
      firstFingerprint: fingerprintForCompare,
      ...(storedBaseline ? { baseline: storedBaseline } : {})
    } as never)
    verdicts.push(...verdictsP)
  }

  // B2/B7：segments.json —— 段号/帧数/首末帧 sha256/成片段文件，续渲与复核都以它为依据。
  // 放在整片判据之外：`--range` 的部分渲染没有 G14/G17 报告，但仍有段明细。
  if (first && segmentOutcomes.length > 0) {
    writeFileSync(
      segmentsJsonPath(opts.outDir),
      JSON.stringify(
        {
          version: 1,
          fps: c.plan.fps,
          durationFrames: c.plan.durationFrames,
          captureBackend: first.captureBackend,
          frameBudget: alphaBudget ?? null,
          stallGapMs: first.stallGap.ms,
          stallGapSource: first.stallGap.source,
          stallGapInputs: stallGapDerived.inputs,
          partial: partialRender,
          segments: segmentOutcomes.map((s) => ({
            index: s.index,
            startFrame: s.startFrame,
            endFrame: s.endFrame,
            frames: s.frames,
            dir: relative(opts.outDir, s.dir),
            waitingLockMs: s.waitingLockMs,
            ...(s.firstSha256 ? { firstSha256: s.firstSha256 } : {}),
            ...(s.lastSha256 ? { lastSha256: s.lastSha256 } : {}),
            ...(encodedSegments?.find((e) => e.index === s.index)?.file
              ? { encoded: relative(opts.outDir, encodedSegments.find((e) => e.index === s.index)?.file as string) }
              : {})
          }))
        },
        null,
        2
      ) + '\n'
    )
  }

  const nonPass = verdicts.filter((v) =>
    (['needs-evidence', 'needs-threshold', 'not-implemented'] as string[]).includes(v.status)
  )
  const blocked = verdicts.some((v) => v.status === 'block' && !forcedIds.has(v.gateId))
  const status: 'qualified' | 'unverified' = blocked || nonPass.length > 0 || opts.envDrift ? 'unverified' : 'qualified'

  const fingerprint = first
    ? buildFingerprint(
        c,
        first,
        verdicts,
        opts,
        status,
        (opts.forced ?? []).find((f) => f.gateId === 'G31')
      )
    : undefined
  if (fingerprint) {
    fingerprint.skippedByBlock = skippedByBlock
    writeFileSync(join(opts.outDir, 'fingerprint.json'), JSON.stringify(fingerprint, null, 2) + '\n')
  }

  // B9 / A5-1：PUB 段是**发布闸门**，不是渲染闸门。只有 full（发布入口）跑它；
  // render / renderFrames / renderFilm 出片时不背发布判据，也不再合成 PUB 的 not-implemented。
  // 判据一条都没改——改的只是段调度。
  const publishEntry = opts.entry === 'full'
  if (publishEntry) {
    // PUB：先把该段未实现的门的 not-implemented 放进去，G31 才能做「跳门」比对
    for (const v of notImplementedVerdicts(
      'PUB',
      stageGateIds('PUB').filter((id) => c.plan.gates.includes(id)),
      implementedGateIds('PUB')
    )) {
      if (!verdicts.some((x) => x.gateId === v.gateId && x.ruleId === v.ruleId)) verdicts.push(v)
    }
  }
  const verdictsPub = publishEntry
    ? await runGates('PUB', {
        stage: 'PUB',
        plan: c.plan,
        project: c.project,
        manifestSet: c.resolved.manifests,
        artifact: c.artifact,
        root: opts.root,
        packagedComponentRoot: join(sdkToolchainRoot, 'components'),
        workDir: opts.outDir,
        overrides: baseOverrides,
        priorVerdicts: verdicts,
        skippedByBlock,
        entry: opts.entry,
        rawCalls,
        componentDirs: Object.fromEntries(c.resolved.componentDirs),
        publish: {
          baseline: {
            available: gitBaseline.available,
            ...(gitBaseline.ref ? { ref: gitBaseline.ref } : {}),
            ...(gitBaseline.commit ? { commit: gitBaseline.commit } : {}),
            ...(gitBaseline.available ? { diffFiles: gitBaseline.diffFiles } : {})
          },
          ...(regressionReport ? { regressionReport } : {}),
          bundleInputs: c.bundleInputs,
          ...(contractTests ? { contractTests } : {})
        },
        ...(lintWaivers ? { lintWaivers } : {}),
        ...(Object.keys(allOverrideReasons).length ? { themeOverrideReasons: allOverrideReasons } : {}),
        ...(fingerprint ? { fingerprint } : {}),
        ...(opts.dropFlags && opts.dropFlags.length ? { faultInjection: { dropFlags: opts.dropFlags } } : {}),
        ...(candidateProbe ? { candidateProbe } : {})
      } as never)
    : []
  verdicts.push(...verdictsPub)

  const finalBlocked = verdicts.some((v) => v.status === 'block' && !forcedIds.has(v.gateId))
  const finalNonPass = verdicts.filter(
    (v) =>
      (['needs-evidence', 'needs-threshold', 'not-implemented'] as string[]).includes(v.status) &&
      !forcedIds.has(v.gateId)
  )
  const finalStatus: 'qualified' | 'unverified' =
    finalBlocked || finalNonPass.length > 0 || opts.envDrift ? 'unverified' : 'qualified'
  if (fingerprint) {
    // PUB 段跑完之后才能算 gatesExecuted（G31 自己也在里面），否则 fingerprint 会漏掉整个 PUB 段
    fingerprint.status = finalStatus
    fingerprint.gatesExecuted = [...new Set(verdicts.map((v) => v.gateId))]
    writeFileSync(join(opts.outDir, 'fingerprint.json'), JSON.stringify(fingerprint, null, 2) + '\n')
  }

  // --register-baseline：只在 C1 条件下登记（否则基线本身不可复现，登记等于固化噪声）
  let baselineRegistered: string | undefined
  if (opts.registerBaseline) {
    if (!firstFpForBaseline || !firstHashesForBaseline || firstHashesForBaseline.length === 0) {
      throw new RefuseError('E_BASELINE_NO_ARTIFACT', {
        what: '--register-baseline',
        why: 'no completed render with frame hashes in this run',
        alternatives: ['run the full entry so frames are produced', 'use declare/preflight for a dry check']
      })
    }
    const c1 =
      firstFpForBaseline !== undefined &&
      secondFpForBaseline !== undefined &&
      compareFingerprints(firstFpForBaseline, secondFpForBaseline).mode === 'C1'
    if (!c1) {
      throw new RefuseError('E_BASELINE_NOT_C1', {
        what: '--register-baseline',
        why: 'the two runs are not C1 (same machine, capture browser, backend, single worker, identical inputs)',
        alternatives: [
          'keep self-compare enabled (default)',
          're-run on the machine/browser that will own the baseline'
        ]
      })
    }
    const dir = writeBaselineStore(opts.root, opts.registerBaseline, firstFpForBaseline, firstHashesForBaseline)
    baselineRegistered = relative(opts.root, dir)
  }

  const runId = digestOf([opts.outDir, startedAt]).slice(0, 16)
  writeFileSync(join(opts.outDir, 'verdicts.json'), JSON.stringify(verdicts, null, 2) + '\n')
  const manifestPath = writeManifest(
    opts,
    runId,
    startedAt,
    opts.entry,
    stages,
    verdicts,
    [
      { kind: 'plan', path: 'plan.json', digest: c.artifact.planDigest },
      ...(existsSync(join(opts.outDir, 'validate-scan.ndjson'))
        ? [{ kind: 'report' as const, path: 'validate-scan.ndjson', digest: digestOf('scan') }]
        : []),
      ...(fingerprint
        ? [{ kind: 'fingerprint' as const, path: 'fingerprint.json', digest: digestOf(fingerprint) }]
        : [])
    ],
    { faultInjectionFlags: opts.dropFlags ?? [] }
  )

  // §3.11 L9：证据索引在 run-manifest 之后生成——G31 的 evidence 指向 run-manifest.json，
  // 先写索引会把「本 run 自己的产物」误记成解析不到。
  const evidenceIndex = buildEvidenceIndex({
    runId,
    entry: opts.entry,
    verdicts,
    outDir: opts.outDir,
    root: opts.root
  })
  mkdirSync(join(opts.outDir, 'evidence'), { recursive: true })
  writeFileSync(join(opts.outDir, 'evidence', 'index.json'), JSON.stringify(evidenceIndex, null, 2) + '\n')

  // §3.3 S10 交付包：只有 full 入口且真的出了帧才封包（render 入口的产物由 G31(7) 拒绝交付）
  let deliveryPath: string | undefined
  if (opts.entry === 'full' && fingerprint && first) {
    const pkg = buildDeliveryPackage({
      outDir: opts.outDir,
      root: opts.root,
      entry: opts.entry,
      status: finalStatus,
      plan: c.plan,
      fingerprint,
      manifestPath,
      evidenceIndex,
      runId,
      ...(existsSync(join(opts.outDir, 'validation-report.json'))
        ? { reportPath: join(opts.outDir, 'validation-report.json') }
        : {}),
      ...(media ? { mediaPath: media.path } : {}),
      // 层组调色的交付帧是**最终画面**（与编码同源）；未声明层组时仍是捕获帧。
      framesDir: finalFrames?.dir ?? join(opts.outDir, 'frames'),
      ...((finalFrames?.sha256 ?? first.frames.frameFileSha256)
        ? { frameHashes: (finalFrames?.sha256 ?? first.frames.frameFileSha256) as string[] }
        : {})
    })
    deliveryPath = pkg.packageDir
  }

  return {
    ...playBakeOutput,
    entry: opts.entry,
    plan: c.plan,
    verdicts,
    // §4.3：0 只用于**交付合格**。render 入口与部分片段没有交付判定（PUB 段不跑），
    // 所以它的最好结果是 12（产物存在但不可标合格），不是 0。
    exitCode: finalBlocked
      ? EXIT.block
      : finalStatus === 'qualified' && opts.entry === 'full' && !partialRender
        ? EXIT.qualified
        : EXIT.unverified,
    ...(fingerprint ? { fingerprint } : {}),
    ...(baselineRegistered ? { baselineRegistered } : {}),
    ...(deliveryPath ? { deliveryPath } : {}),
    ...(first ? { framesCount: first.frames.count } : {}),
    reportPath: join(opts.outDir, 'verdicts.json'),
    manifestPath
  }
}

interface RunManifestStage {
  stage: 'S0' | 'S1' | 'S2' | 'S3' | 'S4' | 'S5' | 'S6' | 'S7' | 'S8' | 'S9' | 'S10'
  startedAt: string
  durationMs: number
}

/**
 * §3.1 把退出码 0 定义为「交付合格（status==='qualified'）」。
 * declare / preflight / probe 不产指纹、不覆盖 P/PUB 段，因此它们的「全绿」也**不是**交付合格：
 * 这类入口最多返回 12（产物/结论存在但不可标合格），绝不返回 0。
 */
function exitCodeFor(verdicts: GateVerdict[], deliverable: boolean): number {
  if (verdicts.some((v) => v.status === 'block')) return EXIT.block
  if (!deliverable) return EXIT.unverified
  if (verdicts.some((v) => ['needs-evidence', 'needs-threshold', 'not-implemented'].includes(v.status)))
    return EXIT.unverified
  return EXIT.qualified
}

/** §3.11 RunManifest：G31 的 evidence 指向它，所以必须真的产出。 */
function writeManifest(
  opts: RunOptions,
  runId: string,
  startedAt: string,
  entry: Entry,
  stages: RunManifestStage[],
  verdicts: GateVerdict[],
  artifacts: Array<{
    kind: 'plan' | 'build' | 'frames' | 'media' | 'report' | 'fingerprint' | 'license'
    path: string
    digest: string
  }>,
  envNotes: { faultInjectionFlags?: string[] }
): string {
  const evidence = verdicts
    .filter((v) => v.evidence)
    .map((v) => ({ gate: v.gateId, ruleId: v.ruleId, ref: v.evidence as string }))
  const manifest = {
    runId,
    startedAt,
    finishedAt: new Date().toISOString(),
    entry,
    stages,
    verdicts,
    artifacts,
    evidence,
    forcedGates: opts.forced ?? [],
    envNotes: {
      ...(envNotes.faultInjectionFlags?.length ? { faultInjectionFlags: envNotes.faultInjectionFlags } : {})
    }
  }
  const p = join(opts.outDir, 'run-manifest.json')
  writeFileSync(p, JSON.stringify(manifest, null, 2) + '\n')
  return p
}

export function buildFingerprint(
  c: Awaited<ReturnType<typeof compile>>,
  first: {
    renderEnv: {
      chromeVersion: string
      chromeFlagsBackend: string[]
      rasterBackend: 'chrome-swiftshader' | 'chrome-gpu' | 'node-skia'
      workers: number
      captureModeActual: 'beginframe' | 'screenshot' | 'unknown'
      hostDerivedFlags: string[]
      hostFramesVersion: string
    }
    /** 页面 __renderSdk:authoring-degraded 通道的解析结果；null = 通道缺失（不得当 0） */
    authoringDegraded?: Array<{
      node: string
      level: 'L0' | 'L1' | 'L2'
      reason: string
      errorBound?: number
      storageMode?: 'baked' | 'keyframes'
    }> | null
  },
  verdicts: GateVerdict[],
  opts: RunOptions,
  status: 'qualified' | 'unverified',
  forcedG31?: { gateId: GateId; reason: string; operator: string }
): RenderFingerprint {
  void forcedG31
  // §2.7：machineId = hash(hostname + cpu + kernel + fontDigest)；缺一项就是伪证据，宁可写 unknown
  const cpuModel = cpus()[0]?.model ?? 'unknown-cpu'
  const fontDigest = digestOf(
    (loadTheme(opts.root, c.project.theme.base, sdkToolchainRoot)?.fonts ?? []).map((f) => f.family + ':' + f.src)
  )
  return {
    projectDigest: digestOf(c.project),
    planDigest: fingerprintPlanDigest(c.plan),
    themeDigest: digestOf(c.artifact.themeResolved),
    registryDigest: digestOf(c.plan.components.map((x) => x.id + '@' + x.version).sort()),
    moduleDigest: digestOf(
      c.artifact.componentClosure.map((x) => x.id + '@' + x.version + ':' + x.moduleDigest).sort()
    ),
    // §10.3：资产类型进比较集（它影响加载器选择，进而影响画面）。
    assetDigest: digestOf(c.plan.assets.map((a) => a.kind + ':' + a.sha256).sort()),
    sdkVersion: c.plan.sdkVersion,
    hostFramesVersion: first.renderEnv.hostFramesVersion,
    // ffmpeg/ffprobe 用实测版本；取不到就写 'unknown'（不编造 §2.5 的 B 类证据）
    ffmpegVersion: detectToolVersion('ffmpeg', ['-version']) ?? 'unknown',
    ffprobeVersion: detectToolVersion('ffprobe', ['-version']) ?? 'unknown',
    machineId: digestOf([hostname(), cpuModel, release(), fontDigest].join('|')),
    fontDigest,
    chromeVersion: first.renderEnv.chromeVersion,
    chromeFlagsBackend: first.renderEnv.chromeFlagsBackend,
    rasterBackend: first.renderEnv.rasterBackend,
    workers: first.renderEnv.workers,
    fps: c.plan.fps,
    width: c.plan.outputWidth,
    height: c.plan.outputHeight,
    durationFrames: c.plan.durationFrames,
    seed: c.plan.seed,
    renderMode: c.plan.renderMode,
    thresholds: c.plan.thresholds,
    baselineId: null,
    baselineSource:
      c.plan.reproStrategy === 'registered-baseline'
        ? 'registered'
        : c.plan.reproStrategy === 'self-compare'
          ? 'self-compare'
          : null,
    envDriftAllowed: opts.envDrift,
    captureModeActual: first.renderEnv.captureModeActual,
    hostDerivedFlags: first.renderEnv.hostDerivedFlags,
    gatesExecuted: [...new Set(verdicts.map((v) => v.gateId))],
    forcedGates: opts.forced ?? [],
    waivers: opts.waivers ?? [],
    status,
    // B11 位（§9-7）：实际值 = 本次渲染里是否至少有一枚实例的模态会拿到采样格（DOM）。
    // 按 manifest.modality 判定，与组件是否真的调用 ctx.supersample 无关（见 schema/src/fingerprint.ts）。
    // 采样格 n×n 是策略常量（4），写进 P4 基线记录；不塞进冻结契约（加字段要配迁移）。
    supersample: supersampleEnabled(c.plan.components.map((p) => p.modality)),
    segmentParallelism: 1,
    entry: opts.entry,
    // V 集合（§2.10 / D3/D4）：文档的变体选择结果，稳定序列化（键排序）
    variantSelections: collectVariantSelections(opts.authoring?.documents ?? []),
    // T 集合（§2.10 / D5）：求解器版本。生成器版本不锁，同一份文档换一版就可能出另一种几何。
    authoringVersion: authoringSolverVersion(),
    // 降级留痕（D5）：只记录不比较——它是产物侧的观测，不是输入。
    // 来源优先页面通道（实测到的降级），其次调用方显式给的清单。
    authoringDegraded: (first.authoringDegraded ?? opts.authoring?.degraded ?? []).map((d) => ({
      node: d.node,
      level: d.level,
      reason: d.reason,
      ...(d.errorBound !== undefined ? { errorBound: d.errorBound } : {}),
      ...(d.storageMode !== undefined ? { storageMode: d.storageMode } : {})
    }))
  }
}

/**
 * 求解器版本：唯一产源是 `authoring` 命名空间的 `meta.solverVersion`。
 * 走命名空间而不是新开包根导出——包根的 5 个运行期导出是形态上限（见 authoring/src/index.ts）。
 */
function authoringSolverVersion(): string {
  const meta = (authoring as { meta?: { solverVersion?: string } }).meta
  return typeof meta?.solverVersion === 'string' ? meta.solverVersion : 'unknown'
}

import { tokenToRgb } from '@framegantry/validator'

export { LOCKED_VERSIONS }
