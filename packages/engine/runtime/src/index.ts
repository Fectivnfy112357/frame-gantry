import { SdkError, DEFAULT_THRESHOLDS, defaultTotalTimeoutMs, RefuseError } from '@framegantry/schema'
import { statSync, statfsSync, mkdirSync, readFileSync, existsSync, writeFileSync, copyFileSync } from 'node:fs'
import { join, dirname } from 'node:path'
import type {
  AuthoringDegradedRecord,
  BuildArtifact,
  RenderPlan,
  FrameSet,
  RenderEnv,
  LogPatternHit,
  RequestRecord,
  TimingReported
} from '@framegantry/schema'
import { buildHyperframesArgv, assertHostArguments } from './argv.ts'
import type { RequiredFlag } from './argv.ts'
import { spawnHyperframes } from './driver.ts'
import { scanFrames } from './capture.ts'
import { computeTimingObserved } from './watchdog.ts'
import { parseRenderMeta, parseRenderMetaText } from './meta.ts'
import { parseAccessLog } from './requests.ts'
import {
  graphicsObservations,
  graphicsIssue,
  collectRenderEnv,
  resolveBrowserExecutable,
  parseBrowserLaunch,
  HF_EXPECTED_VERSION
} from './render-env.ts'
import { logRecords } from './log-records.ts'
import { parseRenderCounts } from './render-counts.ts'
import { assertPageReady } from './page-failure.ts'
import type { RenderCountRecord } from './render-counts.ts'

export { resolveExposurePixels } from './exposure-capture.ts'
export * from './argv.ts'
export * from './chrome-lock.ts'
export * from './capture.ts'
export { validArchive, type CaptureArchive } from './capture-archive.ts'
export * from './watchdog.ts'
export * from './meta.ts'
export * from './requests.ts'
export * from './render-env.ts'
export * from './driver.ts'
export * from './probe.ts'
export * from './render-counts.ts'
export * from './segments.ts'
export * from './render-segments.ts'
export * from './credential.ts'
export * from './backends.ts'
export * from './layers.ts'
export * from './contact-audio.ts'
export * from './world-query.ts'
export * from './world-comparison.ts'
export * from './delivery.ts'
export type { SequenceSelection } from './sequence.ts'

export interface RenderOptions {
  records?: { path: string; budget?: number }
  layer?: import('@framegantry/schema/internal/layers').CaptureLayerId
  workers: number
  startFrame?: number
  endFrame?: number
  envDrift: boolean
  stallGapMs?: number
  /** 推导出的 stall 间隔：显式值优先，其次这里，最后才是 45000 回退 */
  derivedStallGapMs?: number
  totalTimeoutMs?: number
  /** 采集后端：alpha = 整屏可能带透明；opaque = 整屏不透明（alpha 帧数预算不适用） */
  captureBackend?: 'alpha' | 'opaque'
  binPath: string
  framesDir: string
  logPath: string
  requestsLogPath?: string
  requiresWebGpu?: boolean
  faultInjection?: { dropFlags: RequiredFlag[] }
  faults?: string[]
  /** 单一产源：调用方用 buildHyperframesArgv 建好后原样交进来，运行期不得再拼 */
  argv?: string[]
}

export interface FrameStageResult {
  archives?: import('./capture-archive.ts').CaptureArchive[]
  frames: FrameSet
  renderEnv: RenderEnv
  graphics?: ReturnType<typeof graphicsObservations>
  renderLog: { text?: string; path: string; patterns: LogPatternHit[] }
  requests: RequestRecord[]
  requestsAvailable: boolean
  exitCode: number | null
  signal: NodeJS.Signals | null
  durationMs: number
  killed: 'stall' | 'total-timeout' | null
  progressObserved?: boolean
  watch?: import('./watchdog.ts').WatchSnapshot
  totalTimeoutMs?: number
  /** 等锁时长：报告字段，不是 verdict —— 等锁不产生 STALL-GAP */
  waitingLockMs: number
  /** 本次用的采集后端：结构化字段，不靠 grep 文本 */
  captureBackend: 'alpha' | 'opaque'
  /** stall 间隔的实际来源：阈值表仍是 null，这里是运行期推导留痕 */
  stallGap: { ms: number; source: 'explicit' | 'derived' | 'policy-default' }
  timingReported?: TimingReported
  timingObserved?: ReturnType<typeof computeTimingObserved>
  metaEvents: ReturnType<typeof parseRenderMeta>
  /** 每段独立日志的事件边界，用于核对各自的宿主编译页面。 */
  segmentEventCounts?: number[]
  themeViolations: Array<{ instance: string; token: string }> | null
  /** DET-007 的观测值；null = 通道缺失（不得当 0） */
  renderCounts: Record<string, RenderCountRecord> | null
  /**
   * authoring 求解的降级记录；null = 通道缺失（**不得当 0**，与 themeViolations 同一口径）。
   * 通道存在但没有降级行才是 `[]`——两者不可混。
   */
  authoringDegraded: AuthoringDegradedRecord[] | null
}

/**
 * 原样保留进程退出状态。页面明确拒绝挂载或就绪时，即使捕获进程写出帧也不能签发可复用结果。
 */
export function requiresGraphics(plan: RenderPlan, layer?: RenderOptions['layer']) {
  if (layer) return layer === 'three' || layer === 'pixi'
  return !!(
    plan.envRequirement?.requiresThree ||
    plan.envRequirement?.requiresWebGL ||
    plan.envRequirement?.requiresPixi
  )
}
export async function renderFrames(
  artifact: BuildArtifact,
  plan: RenderPlan,
  opts: RenderOptions
): Promise<FrameStageResult> {
  if (opts.requiresWebGpu)
    throw new RefuseError('G11/WEBGPU', {
      what: 'requiresWebGpu',
      why: 'the capture backend is limited to WebGL',
      alternatives: ['use WebGL']
    })
  mkdirSync(opts.framesDir, { recursive: true })
  const argv =
    opts.argv ??
    buildHyperframesArgv({
      compositionFile: artifact.entry,
      outDir: opts.framesDir,
      fps: plan.fps,
      compositionWidth: plan.compositionWidth,
      compositionHeight: plan.compositionHeight,
      workers: opts.workers,
      envDrift: opts.envDrift,
      ...(opts.startFrame !== undefined && opts.endFrame !== undefined
        ? { range: { startFrame: opts.startFrame, endFrame: opts.endFrame } }
        : {}),
      ...(opts.faultInjection ? { faultInjection: opts.faultInjection } : {})
    })

  assertHostArguments(argv, opts.workers, opts.envDrift)
  const env = process.env as Record<string, string | undefined>
  const bp = resolveBrowserExecutable(env)
  // 显式值 > 推导值 > 45000 回退。三者都留痕在结果里（报告要能回答「这个 45s 是怎么来的」）。
  const stallGap = {
    ms: opts.stallGapMs ?? opts.derivedStallGapMs ?? plan.thresholds?.stallGapMs ?? DEFAULT_THRESHOLDS.stallGapMs,
    source: (opts.stallGapMs !== undefined
      ? 'explicit'
      : opts.derivedStallGapMs !== undefined
        ? 'derived'
        : 'policy-default') as 'explicit' | 'derived' | 'policy-default'
  }
  const captureBackend = opts.captureBackend ?? 'alpha'
  const volume = statfsSync(opts.framesDir)
  const frameCount =
    opts.startFrame !== undefined && opts.endFrame !== undefined
      ? opts.endFrame - opts.startFrame + 1
      : plan.durationFrames
  const firstFrameBudget = {
    // 独占归档、对外帧序列和交付副本可能位于不支持写时复制的文件系统。
    frames: frameCount * (plan.reproStrategy === 'none' ? 1 : 2) * (opts.records ? 3 : 1),
    usableBytes:
      volume.bavail * volume.bsize * Number(plan.thresholds?.diskSafetyFactor ?? DEFAULT_THRESHOLDS.diskSafetyFactor)
  }
  if (
    opts.records &&
    (!Number.isSafeInteger(firstFrameBudget.frames * plan.compositionWidth * plan.compositionHeight * 4) ||
      firstFrameBudget.usableBytes <= 0)
  )
    throw new SdkError('E_DISK', 'invalid capture storage estimate')
  const totalTimeoutMs =
    opts.totalTimeoutMs ?? plan.thresholds?.totalTimeoutMs ?? defaultTotalTimeoutMs(plan.durationFrames, plan.fps)
  const driver = await spawnHyperframes(argv, {
    records: opts.records,
    usableRecordBytes: Math.floor(firstFrameBudget.usableBytes / 2),
    binPath: opts.binPath,
    browserPath: bp.path,
    cwd: dirname(artifact.entry),
    logPath: opts.logPath,
    framesDir: opts.framesDir,
    firstFrameBudget,
    stallGapMs: stallGap.ms,
    totalTimeoutMs
  })

  const firstPng = join(opts.framesDir, 'frame_000001.png')
  if (
    driver.killed === 'disk-budget' ||
    (driver.exitCode === 0 &&
      existsSync(firstPng) &&
      statSync(firstPng).size * firstFrameBudget.frames > firstFrameBudget.usableBytes)
  ) {
    throw new SdkError('E_DISK', 'G10/SCALE-DISK first frame exceeds available budget: ' + driver.logPath)
  }
  // 观测缺失类故障直接作用于落盘产物（不是 mock 门禁：门禁读到的确实是坏证据）
  // 故障注入只能作用于「被测证据」，原始日志必须先留档，否则产品自己擦掉证据（reviewer #10）
  if (opts.faults?.includes('empty-log') || opts.faults?.includes('truncate-meta')) {
    copyFileSync(driver.logPath, driver.logPath.replace(/\.log$/, '.full.log'))
  }
  if (opts.faults?.includes('empty-log')) writeFileSync(driver.logPath, '')
  if (opts.faults?.includes('truncate-meta')) {
    const text = readFileSync(driver.logPath, 'utf8')
    const firstTrace = text.split('\n').find((l) => l.includes('[Render:trace]')) ?? ''
    writeFileSync(driver.logPath, firstTrace + '\n')
  }
  const frames = scanFrames(opts.framesDir)
  const logText = existsSync(driver.logPath) ? readFileSync(driver.logPath, 'utf8') : ''
  const metaEvents = parseRenderMetaText(logText, driver.logPath)
  assertPageReady(logText, driver.logPath)
  const patterns = scanLogPatterns(logText, driver.logPath)
  const requests = opts.requestsLogPath ? parseAccessLog(opts.requestsLogPath) : null
  const observedWorker = metaEvents.find((e) => typeof e.workerCount === 'number')?.workerCount
  const modes = new Set(metaEvents.flatMap((e) => (e.browserGpuMode ? [e.browserGpuMode] : [])))
  const observedGpuMode = modes.size === 1 ? [...modes][0] : undefined
  const launch = parseBrowserLaunch(logText)
  const renderEnv = collectRenderEnv({
    argv,
    browserPathVar: bp.varName,
    browserPath: bp.path,
    workers: opts.workers,
    ...(observedWorker !== undefined ? { observedWorkerCount: observedWorker } : {}),
    hostFramesVersion: HF_EXPECTED_VERSION,
    requiresWebGpu: opts.requiresWebGpu ?? false,
    launch,
    ...(observedGpuMode ? { observedGpuMode } : {})
  })
  const graphics = graphicsObservations(logText, driver.logPath)
  if (graphics[0] && graphics.every((o) => o.renderer === graphics[0]!.renderer))
    renderEnv.renderer = graphics[0].renderer
  const captures = new Set(metaEvents.flatMap((e) => (e.captureMode ? [e.captureMode] : [])))
  if (launch.captureMode) captures.add(launch.captureMode)
  if (captures.size === 1) renderEnv.captureModeActual = captures.has('screenshot') ? 'screenshot' : 'beginframe'
  if (driver.exitCode === 0 && !driver.killed) {
    if (modes.size > 1 || captures.size > 1) throw new Error('E_CAPTURE_CONFLICT: ' + driver.logPath)
    const issue = graphicsIssue(renderEnv, graphics, requiresGraphics(plan, opts.layer))
    if (issue)
      throw Object.assign(new Error('E_CAPTURE_GRAPHICS: ' + issue + ' ' + driver.logPath), {
        code: 'E_CAPTURE_GRAPHICS',
        issue,
        logPath: driver.logPath
      })
  }

  const reported: TimingReported | undefined = metaEvents.some((e) => typeof e.framesCompleted === 'number')
    ? {
        source: 'hyperframes-meta',
        framesCompleted: metaEvents.map((e) => e.framesCompleted ?? 0),
        elapsedMs: metaEvents[metaEvents.length - 1]?.elapsedMs ?? 0
      }
    : undefined

  return {
    frames,
    renderEnv,
    graphics,
    renderLog: { text: logText, path: driver.logPath, patterns },
    requests: requests ?? [],
    requestsAvailable: requests !== null,
    exitCode: driver.exitCode,
    signal: driver.signal,
    durationMs: driver.durationMs,
    killed: driver.killed,
    watch: driver.watch,
    progressObserved: true,
    totalTimeoutMs,
    waitingLockMs: driver.waitingLockMs,
    captureBackend,
    stallGap,
    ...(reported ? { timingReported: reported } : {}),
    timingObserved: computeTimingObserved(opts.framesDir),
    metaEvents,
    themeViolations: parseThemeViolations(logText, driver.logPath),
    renderCounts: parseRenderCounts(logText, driver.logPath),
    authoringDegraded: parseAuthoringDegraded(logText, driver.logPath)
  }
}

// 只有通道存在且没有事件才能证明零次。截断行不能消除其他实例已经确认的事件。
function observedEvents<T>(
  text: string,
  path: string,
  channel: string,
  event: string,
  valid: (value: unknown) => value is T
): T[] | null {
  if (!text.includes('__renderSdk:' + channel)) return null
  const records: T[] = []
  const marker = '__renderSdk:' + event
  const damaged = logRecords(text, marker, path, (value) => {
    if (!valid(value)) return false
    records.push(value)
    return true
  })
  return damaged && records.length === 0 ? null : records
}

function named(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0
}

export function parseAuthoringDegraded(logText: string, path = '') {
  return observedEvents(
    logText,
    path,
    'authoring-channel',
    'authoring-degraded',
    (value): value is AuthoringDegradedRecord => {
      const row = value as Partial<AuthoringDegradedRecord> | null
      return (
        !!row &&
        named(row.node) &&
        named(row.reason) &&
        (row.level === 'L0' || row.level === 'L1' || row.level === 'L2') &&
        (row.errorBound === undefined || Number.isFinite(row.errorBound)) &&
        (row.storageMode === undefined || row.storageMode === 'baked' || row.storageMode === 'keyframes')
      )
    }
  )
}

export function parseThemeViolations(logText: string, path = '') {
  return observedEvents(
    logText,
    path,
    'theme-guard-channel',
    'theme-violation',
    (value): value is { instance: string; token: string } => {
      const row = value as { instance?: unknown; token?: unknown } | null
      return named(row?.instance) && named(row?.token)
    }
  )
}

/** 只保留G12④ 已证实会出现的 4 条「不得出现」字符串 + 2 条白名单。 */
export const DENY_LOG_PATTERNS = [
  'sub_timeline_readiness_timeout',
  'No composition found',
  'falling back to screenshot',
  'Failed to load'
] as const

export const WARN_LOG_PATTERNS = ['GPU stall due to ReadPixels', 'PCFSoftShadowMap deprecated'] as const

const FAILED_TO_LOAD_EXEMPTIONS = ['favicon.ico', '/__ready']

export function scanLogPatterns(text: string, path: string): LogPatternHit[] {
  const out: LogPatternHit[] = []
  const lines = text.split('\n')
  for (const [i, line] of lines.entries()) {
    for (const p of DENY_LOG_PATTERNS) {
      if (!line.includes(p)) continue
      const exempted = p === 'Failed to load' && FAILED_TO_LOAD_EXEMPTIONS.some((e) => line.includes(e))
      out.push({ pattern: p, line: i + 1, text: line.trim(), exempted })
    }
    for (const p of WARN_LOG_PATTERNS) {
      if (line.includes(p)) out.push({ pattern: p, line: i + 1, text: line.trim(), exempted: true })
    }
  }
  void path
  return out
}

export function loadedModules(log: string): Array<{ src: string; digest: string }> {
  return Array.from(log.matchAll(/__renderSdk:loaded (\{[^\n]*?\})/g), (m) => JSON.parse(m[1]!))
}
