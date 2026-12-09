import { mkdirSync, writeFileSync, existsSync, readFileSync } from 'node:fs'
import { execFileSync } from 'node:child_process'
import { join, relative } from 'node:path'
import { cpus, release, hostname } from 'node:os'
import { digestOf, compareFingerprints, fingerprintPlanDigest } from '@framegantry/schema'
import type { GateVerdict, GateId, Entry, RenderFingerprint, GateStage } from '@framegantry/schema'
import { runGates, stageGateIds, implementedGateIds, notImplementedVerdicts } from '@framegantry/gates'
import { scanSequence, openFrameSource, validateOutput } from '@framegantry/validator'
import type { RegionSpec } from '@framegantry/validator'
import { postprocess, toolVersion } from '@framegantry/postprocess'
import { resolveTheme } from '@framegantry/compiler'
import { probePage, buildHyperframesArgv, LOCKED_VERSIONS, CAPTURE_BROWSER, parseRawCalls } from '@framegantry/runtime'
import type { RequiredFlag } from '@framegantry/runtime'
import { compile } from './compile.ts'
import { renderArtifact } from './render.ts'
import { gatesForEntry } from './resolve.ts'
import { resolveRawCalls } from './raw-calls.ts'
import { computeGitBaseline } from './git-baseline.ts'
import { RefuseError } from '@framegantry/schema'
import { BASELINE_ID_RE, readBaselineStore, writeBaselineStore } from './baseline.ts'
import type { CandidateProbeReport, ProbeReport } from '@framegantry/schema'
import { loadTheme } from './theme-load.ts'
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
  /** 调用者提供的服务器访问日志路径（缺省 <outDir>/access.log） */
  accessLogPath?: string
  /** G25④ 的跨主题契约报告路径（缺省 components/registry/contract-tests.json） */
  contractTestsPath?: string
  /** LINT-THEME-* 的登记例外（缺省 components/registry/lint-waivers.json） */
  lintWaiversPath?: string
  /** themeOverrides 的 reason 表（缺省 components/registry/override-reasons.json） */
  overrideReasonsPath?: string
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

export async function run(input: unknown, opts: RunOptions): Promise<RunOutcome> {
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
    return { entry: 'declare', plan: c.plan, verdicts, exitCode: code, manifestPath }
  }

  const forcedIds = new Set((opts.forced ?? []).map((f) => f.gateId))
  const aBlocked = verdicts.some((v) => v.status === 'block' && !forcedIds.has(v.gateId))
  const skippedByBlock: GateId[] = []
  const skipStages = (from: GateStage[]) => {
    for (const id of stageGateIdsOf(from)) if (!skippedByBlock.includes(id)) skippedByBlock.push(id)
  }

  if (aBlocked) {
    skipStages(['B', 'C', 'M', 'P'])
  }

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
  if (!aBlocked && !opts.skipProbe) {
    const tProbe = Date.now()
    try {
      const theme = loadTheme(opts.root, c.project.theme.base)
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
  if (!aBlocked) {
    const verdictsC = await runGates('C', {
      stage: 'C',
      plan: c.plan,
      project: c.project,
      manifestSet: c.resolved.manifests,
      artifact: c.artifact,
      root: opts.root,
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
    return { entry: opts.entry, plan: c.plan, verdicts, exitCode: code, manifestPath }
  }

  let first: Awaited<ReturnType<typeof renderArtifact>>['first'] | undefined
  let secondHashes: string[] | undefined
  let secondRun: Awaited<ReturnType<typeof renderArtifact>>['second'] | undefined
  if (!aBlocked) {
    const tRender = Date.now()
    const rendered = await renderArtifact(c.artifact, c.plan, {
      root: opts.root,
      outDir: opts.outDir,
      workers: opts.workers,
      envDrift: opts.envDrift,
      argv: realArgv,
      ...(opts.stallGapMs !== undefined ? { stallGapMs: opts.stallGapMs } : {}),
      ...(opts.totalTimeoutMs !== undefined ? { totalTimeoutMs: opts.totalTimeoutMs } : {}),
      ...(opts.registerBaseline
        ? { selfCompare: opts.selfCompare ?? true }
        : opts.selfCompare !== undefined
          ? { selfCompare: opts.selfCompare }
          : {}),
      ...(opts.faults ? { faults: opts.faults } : {}),
      ...(opts.accessLogPath ? { requestsLogPath: opts.accessLogPath } : {})
    })
    first = rendered.first
    secondHashes = rendered.secondHashes
    secondRun = rendered.second
    mark('S6', tRender)

    const verdictsM = await runGates('M', {
      stage: 'M',
      plan: c.plan,
      project: c.project,
      manifestSet: c.resolved.manifests,
      artifact: c.artifact,
      frameStage: first,
      renderMeta: first.metaEvents,
      ...(first.themeViolations ? { themeViolations: first.themeViolations } : {}),
      root: opts.root,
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
  let media:
    | {
        path: string
        probe: Awaited<ReturnType<typeof postprocess>>['probe']
        audio: Awaited<ReturnType<typeof postprocess>>['audio']
      }
    | undefined
  if (first && !verdicts.some((v) => v.stage === 'M' && v.status === 'block' && !forcedIds.has(v.gateId))) {
    const tScan = Date.now()
    // 采样区规格（solid 才有期望色；ramp/palette 由 validator 记 incomplete，G20 记 needs-threshold）
    const themeRaw = loadTheme(opts.root, c.project.theme.base)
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
      try {
        const pp = await postprocess({
          framesDir,
          fps: c.plan.fps,
          audio: audioPath,
          encodeSpec: c.plan.encodeSpec,
          outFile,
          ...(mixTracks ? { audioTracks: mixTracks, mixDurationSeconds: c.plan.durationFrames / c.plan.fps } : {}),
          target: { lufs: c.project.thresholds.lufs, truePeakDbtp: c.project.thresholds.truePeakDbtp }
        })
        media = { path: pp.mediaPath, probe: pp.probe, audio: pp.audio }
        writeFileSync(join(opts.outDir, 'probe.json'), JSON.stringify(pp.probe, null, 2) + '\n')
        if (pp.audio) writeFileSync(join(opts.outDir, 'audio-measure.json'), JSON.stringify(pp.audio, null, 2) + '\n')
        if (pp.audioError) writeFileSync(join(opts.outDir, 'audio-measure-error.txt'), pp.audioError + '\n')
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
      regionStats: scan.regions,
      ...(media ? { media } : {}),
      ...(secondHashes ? { reproSecondRunHashes: secondHashes } : {}),
      ...(secondRun && fingerprintForCompare
        ? { reproFingerprints: { first: fingerprintForCompare, second: secondFingerprint } }
        : {}),
      ...(secondRun && secondPixels ? { reproSecondPixels: secondPixels } : {}),
      ...(first.frames.frameFileSha256 ? { reproFirstPixels: scan.frames.map((f) => f.pixelSha256) } : {}),
      root: opts.root,
      workDir: opts.outDir,
      overrides: baseOverrides,
      rawCalls,
      requests: { available: first.requestsAvailable, server: first.requestsAvailable ? first.requests : null },
      firstFingerprint: fingerprintForCompare,
      ...(storedBaseline ? { baseline: storedBaseline } : {})
    } as never)
    verdicts.push(...verdictsP)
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

  // PUB：先把该段未实现的门的 not-implemented 放进去，G31 才能做「跳门」比对
  for (const v of notImplementedVerdicts(
    'PUB',
    stageGateIds('PUB').filter((id) => c.plan.gates.includes(id)),
    implementedGateIds('PUB')
  )) {
    if (!verdicts.some((x) => x.gateId === v.gateId && x.ruleId === v.ruleId)) verdicts.push(v)
  }
  const verdictsPub = await runGates('PUB', {
    stage: 'PUB',
    plan: c.plan,
    project: c.project,
    manifestSet: c.resolved.manifests,
    artifact: c.artifact,
    root: opts.root,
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
    ...(overrideReasons ? { themeOverrideReasons: overrideReasons } : {}),
    ...(fingerprint ? { fingerprint } : {}),
    ...(opts.dropFlags && opts.dropFlags.length ? { faultInjection: { dropFlags: opts.dropFlags } } : {}),
    ...(candidateProbe ? { candidateProbe } : {})
  } as never)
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
      framesDir: join(opts.outDir, 'frames'),
      ...(first.frames.frameFileSha256 ? { frameHashes: first.frames.frameFileSha256 } : {})
    })
    deliveryPath = pkg.packageDir
  }

  return {
    entry: opts.entry,
    plan: c.plan,
    verdicts,
    exitCode: finalBlocked ? EXIT.block : finalStatus === 'qualified' ? EXIT.qualified : EXIT.unverified,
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
    (loadTheme(opts.root, c.project.theme.base)?.fonts ?? []).map((f) => f.family + ':' + f.src)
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
    entry: opts.entry
  }
}

import { tokenToRgb } from '@framegantry/gates/post/g20-color'

export { LOCKED_VERSIONS }
