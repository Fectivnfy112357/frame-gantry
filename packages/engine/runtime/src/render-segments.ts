import { mkdirSync, linkSync, copyFileSync, existsSync, readFileSync, writeFileSync, rmSync } from 'node:fs'
import { digestOf, fingerprintPlanDigest } from '@framegantry/schema'
import { join, basename } from 'node:path'
import { scanFrames, scanFrameFiles } from './capture.ts'
import type { FrameStageResult } from './index.ts'
import {
  renderFrames as renderFramesStage,
  scanLogPatterns,
  parseThemeViolations,
  parseRenderCounts,
  parseAuthoringDegraded
} from './index.ts'
import { computeTimingObserved } from './watchdog.ts'
import { parseRenderMeta } from './meta.ts'
import { parseAccessLog } from './requests.ts'
import type { BuildArtifact, RenderPlan } from '@framegantry/schema'
import type { RequiredFlag } from './argv.ts'
import type { SegmentPlanEntry } from './segments.ts'
import { admitCapture, assertCaptureArgv, segmentReuseVerdict } from './credential.ts'
import { readCaptureCredential } from '@framegantry/schema'
import { attachStructureRecord, readStructureRecord, withRenderFacts } from '@framegantry/schema/internal'

export interface SegmentRenderOptions {
  root: string
  outDir: string
  workers: number
  envDrift: boolean
  stallGapMs?: number
  /** B5：按段推导出的 stall 间隔（显式值优先） */
  derivedStallGapMs?: number
  totalTimeoutMs?: number
  framesDir?: string
  selfCompare?: boolean
  faultInjection?: { dropFlags: RequiredFlag[] }
  faults?: string[]
  argv: string[]
  /** 分段时按区间重建同源 argv（单一产源仍是 buildHyperframesArgv） */
  buildArgv?: (range: { startFrame: number; endFrame: number }) => string[]
  segments?: readonly SegmentPlanEntry[]
  /** B8 采集后端：只影响 alpha 预算的适用性，不改像素 */
  captureBackend?: 'alpha' | 'opaque'
  /** 调用者提供的访问日志（产品入口；缺省仍是 <outDir>/access.log，宿主不写就 needs-evidence） */
  requestsLogPath?: string
}

export interface SegmentRunOutcome {
  index: number
  startFrame: number
  endFrame: number
  frames: number
  dir: string
  logPath: string
  killed: 'stall' | 'total-timeout' | null
  waitingLockMs: number
  durationMs: number
  firstSha256?: string
  lastSha256?: string
  /** 段的环境观测（同一后端、同一浏览器；整片的 renderEnv 取第一段） */
  env: FrameStageResult['renderEnv']
}

export interface SegmentRenderOutput {
  first: FrameStageResult
  second?: FrameStageResult
  secondHashes?: string[]
  argvUsed: string[]
  /** 分段明细：kill 后续渲与「分段等价」复核都读它 */
  segments: SegmentRunOutcome[]
  /**
   * 续用了但没有段日志的段号。日志类判据读合并日志时必须能看到这个缺口——
   * 缺段日志与「那一段没有异常行」是两件事，不能混成空。
   */
  reusedWithoutLog: number[]
}

const pad = (n: number) => String(n).padStart(6, '0')

/**
 * 合并日志要读哪些段日志：**从段明细派生**，与「这一段是重渲还是续用」无关。
 * 续用段缺日志时进 missing（证据缺口），不是悄悄少一份——缺段日志与「没有异常行」不同。
 */
export function segmentLogPaths(
  outcomes: readonly SegmentRunOutcome[],
  exists: (path: string) => boolean
): { paths: string[]; missing: number[] } {
  const paths: string[] = []
  const missing: number[] = []
  for (const o of outcomes) {
    if (exists(o.logPath)) paths.push(o.logPath)
    else missing.push(o.index)
  }
  return { paths, missing }
}

/**
 * 只替换 argv 里的 `--output=` 一项：分段的 argv 仍来自同一个 builder（单一产源），
 * 绝不是「另拼一份参数」。与 self-compare 的第二跑用的是同一种改法。
 */
function withOutput(argv: string[], outDir: string): string[] {
  return argv.map((a) => (a.startsWith('--output=') ? '--output=' + outDir : a))
}

function linkOrCopy(from: string, to: string): void {
  try {
    linkSync(from, to)
  } catch {
    copyFileSync(from, to)
  }
}

/**
 * 分段渲染（B7 的前半：分段落盘）。
 *
 * 每段落进自己的目录（`frames/seg-0000`），磁盘峰值因此只有一段；渲完再**硬链**成
 * 规范的 `frames/frame_%06d.png`（同一 inode，不额外占盘），让下游校验器与门禁看到的
 * 仍是「一个整片帧目录」——分段不改变任何判据的输入形态。
 * 硬链失败（跨设备/不支持）退回复制：宁可多占盘，也不让「分段」变成「渲不出来」。
 */
async function renderSegmented(
  artifact: BuildArtifact,
  plan: RenderPlan,
  opts: SegmentRenderOptions,
  segments: readonly SegmentPlanEntry[],
  framesDir: string,
  credentialDigest: string
): Promise<SegmentRenderOutput> {
  mkdirSync(framesDir, { recursive: true })
  const outcomes: SegmentRunOutcome[] = []
  const base = segments[0]?.start ?? 0
  for (const seg of segments) {
    const dir = join(framesDir, 'seg-' + String(seg.index).padStart(4, '0'))
    mkdirSync(dir, { recursive: true })
    const logPath = join(opts.outDir, 'hyperframes.seg-' + String(seg.index).padStart(4, '0') + '.log')
    // kill 后续渲（B7）：**已落盘的完整段零重渲**。判据是「段元数据与本次计划一致 + 帧数正好」，
    // 不是「目录存在」——目录存在但被中途杀掉时帧数不足，必须重渲，否则会把半段当整段。
    const metaPath = join(dir, 'segment.meta.json')
    const planDigest = digestOf({
      plan: fingerprintPlanDigest(plan),
      start: seg.start,
      end: seg.end,
      frames: seg.frames
    })
    if (existsSync(metaPath)) {
      try {
        const meta = JSON.parse(readFileSync(metaPath, 'utf8')) as {
          planDigest?: string
          credentialDigest?: string
          frames?: number
          env?: FrameStageResult['renderEnv']
        }
        const present = scanFrameFiles(dir).length
        // 环境观测也必须落到段元数据里：没有它就不续渲（整片的 renderEnv 取第一段，
        // 编不出「段的环境」会让 fingerprint 记成 unknown，比重渲一次更贵）。
        // 凭据摘要同样必须一致：换了编译产物后，旧段不是「同一份捕获」。
        const verdict = segmentReuseVerdict({
          meta,
          planDigest,
          credentialDigest,
          frames: seg.frames,
          present
        })
        if (verdict.reuse) {
          const files = scanFrameFiles(dir)
          outcomes.push({
            index: seg.index,
            startFrame: seg.start,
            endFrame: seg.end,
            frames: files.length,
            dir,
            logPath,
            killed: null,
            waitingLockMs: 0,
            durationMs: 0,
            env: meta.env as FrameStageResult['renderEnv']
          })
          continue
        }
      } catch {
        // 元数据损坏：当作「没有落盘过」，重渲这一段（不猜）
      }
    }
    const argv = withOutput(
      opts.buildArgv !== undefined ? opts.buildArgv({ startFrame: seg.start, endFrame: seg.end }) : opts.argv,
      dir
    )
    // 分片真正 spawn 的是这份重建后的 argv：与接纳处同一判据，不能只查 opts.argv
    assertCaptureArgv(artifact, argv)
    const result = await renderFramesStage(artifact, plan, {
      backend: 'chrome-swiftshader',
      workers: opts.workers,
      format: 'png-sequence',
      envDrift: opts.envDrift,
      binPath: join(opts.root, 'node_modules/.bin/hyperframes'),
      argv,
      framesDir: dir,
      logPath,
      ...(opts.requestsLogPath ? { requestsLogPath: opts.requestsLogPath } : {}),
      ...(opts.stallGapMs !== undefined ? { stallGapMs: opts.stallGapMs } : {}),
      ...(opts.derivedStallGapMs !== undefined ? { derivedStallGapMs: opts.derivedStallGapMs } : {}),
      ...(opts.totalTimeoutMs !== undefined ? { totalTimeoutMs: opts.totalTimeoutMs } : {}),
      ...(opts.captureBackend ? { captureBackend: opts.captureBackend } : {})
    })
    const files = scanFrameFiles(dir)
    // 段元数据：下次续渲的判据（计划摘要 + 段边界 + 帧数）
    writeFileSync(
      metaPath,
      JSON.stringify(
        {
          planDigest,
          credentialDigest,
          start: seg.start,
          end: seg.end,
          frames: seg.frames,
          env: result.renderEnv
        },
        null,
        2
      ) + '\n'
    )
    outcomes.push({
      index: seg.index,
      startFrame: seg.start,
      endFrame: seg.end,
      frames: files.length,
      dir,
      logPath: result.renderLog.path,
      killed: result.killed,
      waitingLockMs: result.waitingLockMs,
      durationMs: result.durationMs,
      env: result.renderEnv,
      ...(result.frames.frameFileSha256?.[0] ? { firstSha256: result.frames.frameFileSha256[0] } : {}),
      ...(result.frames.frameFileSha256?.at(-1) ? { lastSha256: result.frames.frameFileSha256.at(-1) as string } : {})
    })
  }

  // 组装规范帧目录（硬链优先）：编号从段的全局帧号起算，整片覆盖时与一次跑完完全同序。
  // 同一批里同名 = 分段编号算错（必须失败）；盘上已有的同名 = 上一次运行的产物（续渲时替换）。
  const produced = new Set<string>()
  for (const out of outcomes) {
    const files = scanFrameFiles(out.dir)
    for (const f of files) {
      // 宿主的段内编号从 1 起（--start 后 clip 从 0 开始），这里换算成整片全局编号
      const name = 'frame_' + pad(out.startFrame - base + f.frame) + '.png'
      if (produced.has(name)) throw new Error('E_SEGMENT_FRAME_COLLISION: ' + name)
      produced.add(name)
      const target = join(framesDir, name)
      if (existsSync(target)) rmSync(target, { force: true })
      linkOrCopy(f.path, target)
    }
  }
  void basename

  // 合并日志：门禁读的是「整片那一份」日志，不能只看第一段。
  // 合并路径由**段明细**派生（不是「记着 push 过哪些」）：续渲段也有 logPath，
  // 只合并重渲段会让 framesCompleted 只含最后一段，日志类判据因证据缺失而假通过。
  const merged = segmentLogPaths(outcomes, existsSync)
  const combined = merged.paths.map((p) => readFileSync(p, 'utf8')).join('')
  const logPath = join(opts.outDir, 'hyperframes.log')
  writeFileSync(logPath, combined)
  const assembled = scanFrames(framesDir)
  const requests = opts.requestsLogPath ? parseAccessLog(opts.requestsLogPath) : null
  const firstRun = outcomes[0] as SegmentRunOutcome
  const metaEvents = parseRenderMeta(logPath)
  const logText = combined
  const reported = metaEvents.some((e) => typeof e.framesCompleted === 'number')
    ? {
        source: 'hyperframes-meta' as const,
        framesCompleted: metaEvents.map((e) => e.framesCompleted ?? 0),
        elapsedMs: metaEvents[metaEvents.length - 1]?.elapsedMs ?? 0
      }
    : undefined
  const first: FrameStageResult = {
    frames: assembled,
    renderEnv: firstRun.env,
    renderLog: { path: logPath, patterns: scanLogPatterns(logText, logPath) },
    requests: requests ?? [],
    requestsAvailable: requests !== null,
    exitCode: outcomes.every((o) => o.killed === null) ? 0 : null,
    signal: null,
    durationMs: outcomes.reduce((a, o) => a + o.durationMs, 0),
    killed: outcomes.find((o) => o.killed !== null)?.killed ?? null,
    waitingLockMs: outcomes.reduce((a, o) => a + o.waitingLockMs, 0),
    captureBackend: opts.captureBackend ?? 'alpha',
    stallGap: {
      ms: opts.stallGapMs ?? opts.derivedStallGapMs ?? 45000,
      source:
        opts.stallGapMs !== undefined ? 'explicit' : opts.derivedStallGapMs !== undefined ? 'derived' : 'policy-default'
    },
    timingObserved: computeTimingObserved(framesDir),
    metaEvents,
    themeViolations: parseThemeViolations(logText),
    renderCounts: parseRenderCounts(logText),
    authoringDegraded: parseAuthoringDegraded(logText),
    ...(reported ? { timingReported: reported } : {})
  }
  return { first, argvUsed: [], segments: outcomes, reusedWithoutLog: merged.missing }
}

/**
 * 对外入口：跑完真实渲染后补「合成时刻」结构事实（QP4-01 的 runtime 段）。
 * 记录缺失时什么都不做——不为了能写记录而拦住出片（K2：记录不是前置条件）。
 */
/**
 * 对外入口：跑完真实渲染后补「合成时刻」结构事实（QP4-01 的 runtime 段）。
 * 记录缺失时什么都不做——不为了能写记录而拦住出片（K2：记录不是前置条件）。
 */
export async function renderArtifact(
  artifact: BuildArtifact,
  plan: RenderPlan,
  opts: SegmentRenderOptions
): Promise<SegmentRenderOutput> {
  const out = await renderArtifactInner(artifact, plan, opts)
  attachRenderFacts(artifact, plan, out)
  return out
}

/** 合成时刻：绝对帧、分片明细、渲染出的帧跨度与凭据摘要（只引用凭据，不授权）。 */
export function attachRenderFacts(artifact: BuildArtifact, plan: RenderPlan, out: SegmentRenderOutput): void {
  const record = readStructureRecord(artifact)
  if (!record) return
  const credential = readCaptureCredential(artifact)
  const segments = out.segments.map((s) => ({
    index: s.index,
    startFrame: s.startFrame,
    endFrame: s.endFrame,
    frames: s.frames,
    dir: s.dir
  }))
  const renderedRanges = segments
    .filter((s) => s.frames > 0)
    .map((s) => ({ startFrame: s.startFrame, endFrame: s.endFrame }))
    .sort((a, b) => a.startFrame - b.startFrame)
  attachStructureRecord(
    artifact,
    withRenderFacts(record, {
      segments,
      renderedRanges,
      captureCredentialDigest: credential?.digest ?? null,
      fps: plan.fps,
      durationFrames: plan.durationFrames
    })
  )
}

async function renderArtifactInner(
  artifact: BuildArtifact,
  plan: RenderPlan,
  opts: SegmentRenderOptions
): Promise<SegmentRenderOutput> {
  // 接纳（QP2-03）：凭据必须存在且与盘上产物一致，否则这次捕获不成立——不起浏览器、不产生帧。
  const credential = admitCapture(artifact, plan)
  const framesDir = opts.framesDir ?? join(opts.outDir, 'frames')
  mkdirSync(framesDir, { recursive: true })

  // 捕获要素绑定：argv 的 --composition= 必须就是这份产物（否则等于用旧凭据抓新页面）。
  assertCaptureArgv(artifact, opts.argv)

  const segments = opts.segments ?? []
  if (segments.length > 1) return renderSegmented(artifact, plan, opts, segments, framesDir, credential.digest)

  const only = segments[0]
  const partial = only !== undefined && (only.start > 0 || only.end < plan.durationFrames - 1) ? only : undefined
  const argv =
    partial && opts.buildArgv
      ? withOutput(opts.buildArgv({ startFrame: partial.start, endFrame: partial.end }), framesDir)
      : opts.argv
  // 最终 spawn 用的 argv（可能来自 buildArgv）都要绑回产物
  assertCaptureArgv(artifact, argv)

  const first = await renderFramesStage(artifact, plan, {
    backend: 'chrome-swiftshader',
    workers: opts.workers,
    format: 'png-sequence',
    envDrift: opts.envDrift,
    binPath: join(opts.root, 'node_modules/.bin/hyperframes'),
    framesDir,
    logPath: join(opts.outDir, 'hyperframes.log'),
    requestsLogPath: opts.requestsLogPath ?? join(opts.outDir, 'access.log'),
    argv,
    ...(opts.stallGapMs !== undefined ? { stallGapMs: opts.stallGapMs } : {}),
    ...(opts.derivedStallGapMs !== undefined ? { derivedStallGapMs: opts.derivedStallGapMs } : {}),
    ...(opts.totalTimeoutMs !== undefined ? { totalTimeoutMs: opts.totalTimeoutMs } : {}),
    ...(opts.captureBackend ? { captureBackend: opts.captureBackend } : {}),
    ...(opts.faultInjection ? { faultInjection: opts.faultInjection } : {}),
    ...(opts.faults ? { faults: opts.faults } : {})
  })

  const segmentOutcomes: SegmentRunOutcome[] = [
    {
      index: only?.index ?? 0,
      startFrame: only?.start ?? 0,
      endFrame: only?.end ?? plan.durationFrames - 1,
      frames: first.frames.count,
      dir: framesDir,
      logPath: first.renderLog.path,
      killed: first.killed,
      waitingLockMs: first.waitingLockMs,
      durationMs: first.durationMs,
      env: first.renderEnv,
      ...(first.frames.frameFileSha256?.[0] ? { firstSha256: first.frames.frameFileSha256[0] } : {}),
      ...(first.frames.frameFileSha256?.at(-1) ? { lastSha256: first.frames.frameFileSha256.at(-1) as string } : {})
    }
  ]

  // 第一次渲染被 watchdog kill 或没出帧时，自比对没有比较对象：不再起第二个 browser
  const wantSelfCompare =
    (opts.selfCompare ?? plan.reproStrategy === 'self-compare') && first.killed === null && first.frames.count > 0
  if (!wantSelfCompare) return { first, argvUsed: [], segments: segmentOutcomes, reusedWithoutLog: [] }

  // D8〔建议默认〕：self-compare = 第二次渲染（新 browser 实例），比较文件字节
  const secondDir = join(opts.outDir, 'run-b', 'frames')
  mkdirSync(secondDir, { recursive: true })
  const secondArgv = argv.map((a) => (a.startsWith('--output=') ? '--output=' + secondDir : a))
  const secondRun = await renderFramesStage(artifact, plan, {
    backend: 'chrome-swiftshader',
    workers: opts.workers,
    format: 'png-sequence',
    envDrift: opts.envDrift,
    binPath: join(opts.root, 'node_modules/.bin/hyperframes'),
    argv: secondArgv,
    framesDir: secondDir,
    logPath: join(opts.outDir, 'run-b', 'hyperframes.log'),
    ...(opts.stallGapMs !== undefined ? { stallGapMs: opts.stallGapMs } : {}),
    ...(opts.derivedStallGapMs !== undefined ? { derivedStallGapMs: opts.derivedStallGapMs } : {}),
    ...(opts.totalTimeoutMs !== undefined ? { totalTimeoutMs: opts.totalTimeoutMs } : {})
  })
  const second = scanFrames(secondDir)
  return {
    first,
    second: secondRun,
    secondHashes: second.frameFileSha256 ?? [],
    argvUsed: [],
    segments: segmentOutcomes,
    reusedWithoutLog: []
  }
}
