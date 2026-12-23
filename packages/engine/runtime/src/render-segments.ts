import { encodeCheckpointJson } from '@framegantry/authoring/internal'
import {
  mkdirSync,
  statSync,
  renameSync,
  readdirSync,
  mkdtempSync,
  linkSync,
  copyFileSync,
  existsSync,
  readFileSync,
  writeFileSync,
  rmSync
} from 'node:fs'
import {
  digestOf,
  fingerprintPlanDigest,
  defaultTotalTimeoutMs,
  DEFAULT_THRESHOLDS,
  sha256Hex
} from '@framegantry/schema'
import { join, basename, dirname } from 'node:path'
import { scanFrames, scanFrameFiles } from './capture.ts'
import type { FrameStageResult } from './index.ts'
import {
  renderFrames as renderFramesStage,
  requiresGraphics,
  scanLogPatterns,
  parseThemeViolations,
  parseRenderCounts,
  parseAuthoringDegraded
} from './index.ts'
import { computeTimingObserved } from './watchdog.ts'
import { probeCaptureDevice } from './probe.ts'
import { graphicsObservations, graphicsIssue, HF_EXPECTED_VERSION } from './render-env.ts'
import { parseRenderMetaText } from './meta.ts'
import { parseAccessLog } from './requests.ts'
import type { BuildArtifact, RenderPlan } from '@framegantry/schema'
import type { RequiredFlag } from './argv.ts'
import type { SegmentPlanEntry } from './segments.ts'
import { admitCapture, assertCaptureArgv, COMPOSITION_FLAG, segmentReuseVerdict } from './credential.ts'
import { readCaptureCredential } from '@framegantry/schema'
import { attachStructureRecord, readStructureRecord, withRenderFacts } from '@framegantry/schema/internal'
import {
  allowedLayerCompositions,
  assertCapturedLayerAlpha,
  assertLayerEntries,
  layerCapturePlanOf,
  layerDirOf,
  layerSequenceState
} from './layers.ts'
import type { LayerAlphaProof, LayerCapturePlan } from './layers.ts'
import { captureExposureFrameSequence, exposureShot } from './exposure-capture.ts'
import type { ExposureSequenceResult } from './exposure-capture.ts'
import { assertCaptureOptions, buildHyperframesArgv } from './argv.ts'
import {
  exposureCapturePlan,
  exposureScale,
  hasDisplayReferencePage,
  readExposurePage,
  readVehicleCaptureClock,
  type VehicleCaptureClock
} from '@framegantry/compiler'
import {
  liveVehicleCheckpoints,
  vehicleCapturePage,
  vehiclePrefixIdentity,
  vehicleReceiptsIn,
  type VehicleRenderCheckpoint
} from './vehicle-checkpoint.ts'
import type { CaptureLayerId } from '@framegantry/schema/internal/layers'
import { vehicleContinuation } from './vehicle-continuation.ts'
import { beginCapture, validArchive, type CaptureArchive } from './capture-archive.ts'
import { publishRun, validateWorldPass, worldCursor } from './world-run.ts'
import { readWorldManifest } from '@framegantry/compiler'

export interface SegmentRenderOptions {
  revision?: string
  /** 每次启动允许的原始提交日志字节数。 */
  recordBudgetBytes?: number
  root: string
  outDir: string
  workers: number
  envDrift: boolean
  stallGapMs?: number
  /** 按段推导出的 stall 间隔（显式值优先） */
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
  resume?: boolean
  /** Optional clock for one admitted shot.game-race instance in this capture only. */
  vehicleClock?: VehicleCaptureClock
  /** B8 采集后端：只影响 alpha 预算的适用性，不改像素 */
  captureBackend?: 'alpha' | 'opaque'
  /** 调用者提供的访问日志（仅显式指定时读取） */
  requestsLogPath?: string
  /**
   * 分层捕获：打开后每段按层各抓一遍（同段、同绝对帧），产物在 段目录/layers/<层>。
   * 只有编译产物绑定了层组作用域时才允许打开（否则 E_LAYER_CAPTURE_UNBOUND）。
   */
  layerCapture?: boolean
  /** 分层页的 argv：唯一产源仍是 buildHyperframesArgv，只换 compositionFile。 */
  buildLayerArgv?: (layer: CaptureLayerId, range?: { startFrame: number; endFrame: number }) => string[]
  /**
   * 曝光采样：给了才跑（缺省 = 一次都不跑）。子帧页由编译器产出
   * （`index.exposure.html`，绑在产物上，不序列化）。
   *
   * 约束：只支持已合成的页面（不接受先平均各层、再叠回的捕获）；技术分段不裁快门。
   * 采样数与快门由调用方给（本包不造默认值），未授权时计划解算直接拒绝。
   */
  exposure?: {
    samples: number
    shutter: number
    authorized: boolean
    shot: { start: number; end: number; stops?: readonly number[] }
  }
}

/** 一层的落盘结果：目录、帧数、日志（与整段日志分开记，便于定位「哪一层少帧」）。 */
export interface LayerPassOutcome {
  archive?: CaptureArchive
  dir: string
  frames: number
  logPath: string
  /** 透明捕获的证明状态：unproven 是缺口（段内没有空窗口帧），不是通过 */
  alphaProof?: LayerAlphaProof
}

export type SegmentLayerOutcomes = Partial<Record<CaptureLayerId, LayerPassOutcome>>

export interface SegmentRunOutcome {
  archive?: CaptureArchive
  reused?: boolean
  exitCode: number | null
  signal: NodeJS.Signals | null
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
  /** 该段每层的落盘结果（仅在分层捕获时出现） */
  layer?: SegmentLayerOutcomes
}

export interface SegmentRenderOutput {
  selection?: import('./sequence.ts').SequenceSelection
  runId?: string
  audioTracks?: import('@framegantry/postprocess').MixTrackInput[]
  first: FrameStageResult
  second?: FrameStageResult
  secondHashes?: string[]
  launches: string[][]
  /** 分段明细：kill 后续渲与「分段等价」复核都读它 */
  segments: SegmentRunOutcome[]
  /**
   * 续用了但没有段日志的段号。日志类判据读合并日志时必须能看到这个缺口——
   * 缺段日志与「那一段没有异常行」是两件事，不能混成空。
   */
  reusedWithoutLog: number[]
  /** 曝光采样的产物与逐帧计划（未开启时不存在，不是空数组） */
  exposure?: ExposureSequenceResult
}

const pad = (n: number) => String(n).padStart(6, '0')

export function assertCaptureComplete(stage: FrameStageResult) {
  if (!stage.killed && !stage.signal && stage.exitCode === 0 && stage.frames.count) return
  const { killed, signal, exitCode, watch, stallGap, totalTimeoutMs } = stage
  const logPath = stage.renderLog.path
  throw Object.assign(new Error('E_ASSEMBLY_CAPTURE: ' + (killed ?? signal ?? 'exit ' + exitCode) + ' ' + logPath), {
    code: 'E_ASSEMBLY_CAPTURE',
    killed,
    signal,
    exitCode,
    watch,
    stallGap,
    totalTimeoutMs,
    logPath
  })
}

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

// 模板、段窗和层分别核实后，只有进程分配的输入页和暂存位置可以替换。
function commandIdentity(argv: string[]) {
  return argv.map((a) =>
    a.startsWith(COMPOSITION_FLAG) ? '--composition=<template>' : a.startsWith('--output=') ? '--output=<frames>' : a
  )
}

function layerCommands(
  artifact: BuildArtifact,
  opts: CaptureTask,
  plan: LayerCapturePlan,
  segmentDir: string,
  range: { startFrame: number; endFrame: number }
) {
  const commands = new Map<CaptureLayerId, string[]>()
  if (!opts.buildLayerArgv) throw new Error('E_LAYER_CAPTURE_NO_ARGV: layer capture needs buildLayerArgv')
  for (const id of plan.layers) {
    const argv = withOutput(opts.buildLayerArgv(id, range), layerDirOf(segmentDir, id))
    assertCaptureArgv(artifact, argv, allowedLayerCompositions(plan))
    if (!argv.includes(COMPOSITION_FLAG + plan.binding.entries[id]!.file)) throw Error('E_LAYER_PAGE_MISMATCH: ' + id)
    commands.set(id, argv)
  }
  return commands
}

function readSegmentMeta(path: string) {
  const raw = readFileSync(path, 'utf8')
  try {
    const meta: unknown = JSON.parse(raw)
    if (meta && typeof meta === 'object' && !Array.isArray(meta)) return meta
  } catch (error) {
    if (!(error instanceof SyntaxError)) throw error
  }
  process.emitWarning(path + ': invalid segment metadata, rendering again', { code: 'FG_SEGMENT_DAMAGED' })
  return {}
}

function linkOrCopy(from: string, to: string): void {
  try {
    linkSync(from, to)
  } catch {
    copyFileSync(from, to)
  }
}

type CaptureTask = SegmentRenderOptions & {
  totalTimeoutMs: number
  deadline: number
  renderer?: string
  launches: string[][]
}
async function capturePass(
  artifact: BuildArtifact,
  plan: RenderPlan,
  opts: CaptureTask,
  pass: {
    argv: string[]
    framesDir: string
    logPath: string
    startFrame?: number
    endFrame?: number
    layer?: CaptureLayerId
    segment?: number
    sample?: number
    displayReference?: boolean
    outputFrame?: number
  }
) {
  const remaining = opts.deadline - Date.now()
  if (remaining <= 0)
    throw Object.assign(new Error('E_ASSEMBLY_CAPTURE: total-timeout before ' + pass.logPath), {
      code: 'E_ASSEMBLY_CAPTURE',
      killed: 'total-timeout',
      segment: pass.segment,
      totalTimeoutMs: opts.totalTimeoutMs,
      logPath: pass.logPath
    })
  const { segment, ...input } = pass
  const { workers, envDrift, requestsLogPath, stallGapMs, derivedStallGapMs, captureBackend, faultInjection, faults } =
    opts
  const binPath = join(opts.root, 'node_modules/hyperframes/bin/hyperframes.mjs')
  const attempt =
    workers === 1 && !envDrift ? beginCapture(artifact, plan, pass, opts.recordBudgetBytes, opts.outDir) : undefined
  const argv = attempt?.argv ?? input.argv
  opts.launches.push(
    argv.map((a) =>
      a.startsWith('--composition=') || a.startsWith('--output=')
        ? a.split('=')[0] + '=' + basename(a.slice(a.indexOf('=') + 1))
        : a
    )
  )
  let stage: FrameStageResult
  try {
    stage = await renderFramesStage(artifact, plan, {
      ...input,
      framesDir: attempt?.framesDir ?? input.framesDir,
      logPath: attempt?.logPath ?? input.logPath,
      argv,
      records: attempt?.records,
      workers,
      envDrift,
      requestsLogPath,
      stallGapMs,
      derivedStallGapMs,
      captureBackend,
      faultInjection,
      faults,
      binPath,
      totalTimeoutMs: remaining
    })
    assertCaptureComplete(stage)
    if (attempt) {
      const archive = attempt.archive(stage, binPath)
      validateWorldPass(artifact, plan, archive)
      clearSegmentFrames(pass.framesDir)
      attempt.publish(stage, archive)
      stage.archives = [archive]
    }
  } catch (error) {
    if (error instanceof Error) Object.assign(error, { segment, layer: pass.layer })
    throw error
  } finally {
    attempt?.dispose()
  }
  const renderer = stage.graphics?.[0]?.renderer
  if (renderer) {
    if (opts.renderer !== undefined && renderer !== opts.renderer)
      throw new Error('E_CAPTURE_DEVICE_CHANGED: ' + pass.logPath)
    opts.renderer = renderer
  }
  return stage
}

function clearSegmentFrames(dir: string) {
  if (!existsSync(dir)) return
  for (const file of readdirSync(dir)) if (/^frame_\d{6}\.png$/.test(file)) rmSync(join(dir, file))
}

function layerEvidence(layers: CaptureLayerId[], dir: string, logPath: string) {
  return digestOf(
    layers.map((id) => {
      const log = logPath.replace(/\.log$/, '.layer-' + id + '.log')
      return {
        id,
        frames: scanFrames(layerDirOf(dir, id)).frameFileSha256,
        log: existsSync(log) ? digestOf(readFileSync(log, 'utf8')) : null
      }
    })
  )
}

/**
 * 分层捕获：把同一段、同一批绝对帧按层各抓一遍。
 *
 * 为什么不是「只抓被调色的那一层」：整片页只有一个合成面，扣不出某一层的贡献。
 * 要按层调色再合成，就必须拿到每一层自己的透明画面，按宿主 z 序叠回去。
 * 每一层的 argv 仍由同一产源构造（只换 --composition=），并各自绑回产物。
 */
async function renderLayerPasses(
  artifact: BuildArtifact,
  plan: RenderPlan,
  opts: CaptureTask,
  layerPlan: LayerCapturePlan,
  segmentDir: string,
  seg: { index: number; startFrame: number; endFrame: number; frames: number },
  range?: { startFrame: number; endFrame: number },
  commands = layerCommands(
    artifact,
    opts,
    layerPlan,
    segmentDir,
    range ?? { startFrame: seg.startFrame, endFrame: seg.endFrame }
  )
): Promise<SegmentLayerOutcomes> {
  const prefix = 'hyperframes.seg-' + String(seg.index).padStart(4, '0')
  const out: SegmentLayerOutcomes = {}
  for (const id of layerPlan.layers) {
    const dir = layerDirOf(segmentDir, id)
    mkdirSync(dir, { recursive: true })
    const argv = commands.get(id)!
    const logPath = join(opts.outDir, prefix + '.layer-' + id + '.log')
    if (opts.envDrift) clearSegmentFrames(dir)
    const result = await capturePass(artifact, plan, opts, {
      argv,
      framesDir: dir,
      logPath,
      layer: id,
      startFrame: seg.startFrame,
      endFrame: seg.endFrame,
      segment: seg.index
    })
    // 层必须是恰好 1..N：少一帧会让合成后的后半段「定格」，编号跳变会让时间轴错位。
    const state = layerSequenceState(dir, seg.frames)
    if (!state.complete)
      throw new Error(
        'E_LAYER_FRAME_COUNT: layer ' +
          id +
          ' has ' +
          state.frames +
          ' frames (' +
          String(state.first) +
          '..' +
          String(state.last) +
          '), segment expects 1..' +
          seg.frames
      )
    // 透明捕获的层：**每一帧**都要带 alpha，且段内的「无实例活动帧」必须真的全透明
    // （有 alpha 通道 ≠ 有透明覆盖；几何铺满画幅的帧全不透明是合法遮挡，不当烘底判）。
    const alphaProof = assertCapturedLayerAlpha(layerPlan, segmentDir, id, seg.startFrame, seg.frames)
    out[id] = { dir, frames: state.frames, logPath: result.renderLog.path, alphaProof, archive: result.archives?.[0] }
  }
  return out
}

/**
 * 分段渲染。
 *
 * 每段落进自己的目录（`frames/seg-0000`），完整段留在盘上用于续渲；渲完再**硬链**成
 * 规范的 `frames/frame_%06d.png`（同一 inode，不额外占盘），让下游校验器与门禁看到的
 * 仍是「一个整片帧目录」——分段不改变任何判据的输入形态。
 * 硬链失败（跨设备/不支持）退回复制：宁可多占盘，也不让「分段」变成「渲不出来」。
 */
/** Soundtrack targets and encoding do not change what the capture page draws. */
function capturePlanDigest(plan: RenderPlan): string {
  const { thresholds, encodeSpec, ...capture } = plan
  const { lufs, truePeakDbtp, lufsTolerance, ...renderThresholds } = thresholds ?? DEFAULT_THRESHOLDS
  void [encodeSpec, lufs, truePeakDbtp, lufsTolerance]
  return fingerprintPlanDigest({ ...capture, thresholds: renderThresholds })
}

// Single and segmented capture select the same scoped continuation candidates.
function captureCheckpoints(
  live: VehicleRenderCheckpoint | undefined,
  existing: readonly VehicleRenderCheckpoint[]
): readonly VehicleRenderCheckpoint[] {
  const seen = new Set<string>()
  return [...(live ? [live] : []), ...existing]
    .filter(({ state }) => {
      const identity = vehiclePrefixIdentity(state)
      if (!identity || seen.has(identity)) return false
      seen.add(identity)
      return true
    })
    .slice(0, 20)
    .map(({ owner, state: { viewTrace: _viewTrace, ...state } }) => ({ owner, state }))
}

async function renderSegmented(
  artifact: BuildArtifact,
  plan: RenderPlan,
  opts: CaptureTask,
  segments: readonly SegmentPlanEntry[],
  framesDir: string,
  credentialDigest: string,
  layerPlan: LayerCapturePlan | null,
  sourceClock?: VehicleCaptureClock
): Promise<SegmentRenderOutput> {
  mkdirSync(framesDir, { recursive: true })
  const outcomes: SegmentRunOutcome[] = []
  const base = segments[0]?.start ?? 0
  const { totalTimeoutMs } = opts
  const logs: string[] = []
  const device = opts.resume ? await probeCaptureDevice(requiresGraphics(plan)) : null
  if (device?.renderer) opts.renderer = device.renderer
  // Each admitted vehicle owns only the active part of its own source history.
  const useCheckpoints =
    (opts.resume || sourceClock) &&
    opts.workers === 1 &&
    !layerPlan &&
    !opts.exposure &&
    (!sourceClock || opts.resume || base === 0) &&
    segments.every((s, i) => (i === 0 || segments[i - 1]!.end + 1 === s.start) && s.end + 1 - s.start === s.frames)
  const vehicles = useCheckpoints ? plan.components.filter(({ id }) => id === 'shot.game-race') : []
  if (sourceClock && !useCheckpoints)
    throw new Error('E_DOMAIN_VEHICLE_CAPTURE: independent clock needs contiguous capture segments from frame zero')
  const checkpoints = liveVehicleCheckpoints(vehicles)
  const continuation = opts.resume
    ? vehicleContinuation(opts.outDir, plan, artifact, credentialDigest, sourceClock)
    : undefined
  const contactDigest = (batch: NonNullable<ReturnType<typeof vehicleReceiptsIn>>) =>
    digestOf(encodeCheckpointJson(batch.map(({ checkpoint, contacts }) => [checkpoint.owner, contacts])))
  const adopt = (batch: NonNullable<ReturnType<typeof vehicleReceiptsIn>>, nextFrame: number) => {
    for (const { checkpoint } of batch) checkpoints.adopt(checkpoint, nextFrame)
  }
  for (const seg of segments) {
    checkpoints.advance(seg.start)
    const owners = vehicles
      .filter(({ startFrame, endFrame }) => startFrame <= seg.end && endFrame > seg.start)
      .map(({ instancePath, startFrame, endFrame }) => {
        const owner = { instancePath, startFrame, endFrame }
        return {
          ...owner,
          previous: captureCheckpoints(checkpoints.get(instancePath), continuation?.before(owner, seg.start) ?? [])
        }
      })
    const readReceipt = (log: string, nonce: string) =>
      vehicleReceiptsIn(log, nonce, seg.start, seg.end + 1, { outputFps: plan.fps, sourceClock }, owners)
    const dir = join(framesDir, 'seg-' + String(seg.index).padStart(4, '0'))
    mkdirSync(dir, { recursive: true })
    const logPath = join(opts.outDir, 'hyperframes.seg-' + String(seg.index).padStart(4, '0') + '.log')
    // kill 后续渲：**已落盘的完整段零重渲**。判据是「段元数据与本次计划一致 + 帧数正好」，
    // 不是「目录存在」——目录存在但被中途杀掉时帧数不足，必须重渲，否则会把半段当整段。
    const metaPath = join(dir, 'segment.meta.json')
    const range = { startFrame: seg.start, endFrame: seg.end }
    const argv = withOutput(opts.buildArgv?.(range) ?? opts.argv, dir)
    assertCaptureArgv(artifact, argv)
    const commands = layerPlan ? layerCommands(artifact, opts, layerPlan, dir, range) : undefined
    const planDigest = digestOf({
      plan: capturePlanDigest(plan),
      argv: commandIdentity(argv),
      base: commandIdentity(opts.argv),
      layers: commands && Array.from(commands, ([id, args]) => [id, commandIdentity(args)]),
      hostVersion: HF_EXPECTED_VERSION,
      workers: opts.workers,
      envDrift: opts.envDrift,
      captureBackend: opts.captureBackend ?? 'alpha',
      ...(sourceClock ? { sourceClock } : {}),
      start: seg.start,
      end: seg.end,
      frames: seg.frames
    })
    if (device && existsSync(metaPath) && existsSync(logPath) && statSync(logPath).size > 0) {
      try {
        const text = readFileSync(logPath, 'utf8')
        const meta = readSegmentMeta(metaPath) as {
          archive?: CaptureArchive
          cursor?: ReturnType<typeof worldCursor>
          layer?: SegmentLayerOutcomes
          layersDigest?: string
          renderer?: string
          exitCode?: number
          signal?: NodeJS.Signals | null
          progressObserved?: boolean
          planDigest?: string
          credentialDigest?: string
          logDigest?: string
          frameDigest?: string
          frames?: number
          vehicleCaptureNonce?: string
          vehicleContactDigest?: string
          env?: FrameStageResult['renderEnv']
        }
        // 段帧也按编号集合验（1..N）：计数相等但缺一帧又多一张旧图时不能续用。
        const baseState = layerSequenceState(dir, seg.frames)
        const present = baseState.complete ? seg.frames : -1
        // 环境观测也必须落到段元数据里：没有它就不续渲（整片的 renderEnv 取第一段，
        // 编不出「段的环境」会让 fingerprint 记成 unknown，比重渲一次更贵）。
        // 凭据摘要同样必须一致：换了编译产物后，旧段不是「同一份捕获」。
        // 续用前也要看分层产物——「段帧齐、层帧缺」不是同一次捕获。
        // 续用前按编号集合验每层：缺帧、多余旧图、编号跳变都不算同一段产物（-1 = 不完整）。
        const layerPresent: Record<string, number> | null = layerPlan
          ? Object.fromEntries(
              layerPlan.layers.map((id) => {
                const state = layerSequenceState(layerDirOf(dir, id), seg.frames)
                return [id, state.complete ? seg.frames : -1]
              })
            )
          : null
        const graphics = graphicsObservations(text, logPath)
        const verdict = segmentReuseVerdict({
          device,
          meta,
          planDigest,
          credentialDigest,
          frames: seg.frames,
          present,
          layerPlanDigest: layerPlan ? layerPlan.binding.layerPlanDigest : null,
          ...(layerPresent ? { layerPresent } : {}),
          ...(layerPlan ? { layerIds: layerPlan.layers } : {})
        })
        const frameProof =
          verdict.reuse &&
          meta.exitCode === 0 &&
          meta.signal === null &&
          meta.progressObserved === true &&
          meta.renderer === (graphics[0]?.renderer ?? '') &&
          !graphicsIssue(meta.env!, graphics, requiresGraphics(plan)) &&
          meta.logDigest === digestOf(text) &&
          !!meta.archive &&
          validArchive(meta.archive, artifact.hostHtmlDigest, parseRenderMetaText(text)[0]?.renderJobId) &&
          meta.cursor !== undefined &&
          digestOf(meta.cursor) === digestOf(worldCursor(meta.archive)) &&
          meta.archive.binding.start === seg.start &&
          meta.archive.binding.end === seg.end + 1 &&
          meta.frameDigest === digestOf(meta.archive.frameHashes) &&
          digestOf(commandIdentity(meta.archive.argv)) === digestOf(commandIdentity(argv)) &&
          (!layerPlan ||
            layerPlan.layers.every((id) => {
              const archive = meta.layer?.[id]?.archive
              const log = logPath.replace(/\.log$/, '.layer-' + id + '.log')
              return (
                archive &&
                existsSync(log) &&
                validArchive(archive, artifact.hostHtmlDigest, archive.job) &&
                archive.binding.layer === id &&
                archive.binding.start === seg.start &&
                archive.binding.end === seg.end + 1 &&
                archive.template.sha256 === layerPlan.binding.entries[id]!.digest &&
                archive.trace.sha256 === sha256Hex(readFileSync(log)) &&
                digestOf(commandIdentity(archive.argv)) === digestOf(commandIdentity(commands!.get(id)!)) &&
                digestOf(archive.frameHashes) === digestOf(scanFrames(layerDirOf(dir, id)).frameFileSha256)
              )
            })) &&
          meta.archive.trace.sha256 === sha256Hex(text) &&
          meta.layersDigest === layerEvidence(layerPlan?.layers ?? [], dir, logPath)
            ? scanFrames(dir)
            : null
        const frameHashes = frameProof?.frameFileSha256
        const resumed =
          frameProof && owners.length && typeof meta.vehicleCaptureNonce === 'string'
            ? readReceipt(text, meta.vehicleCaptureNonce)
            : undefined
        const usableReceipt = resumed && meta.vehicleContactDigest === contactDigest(resumed) ? resumed : undefined
        if (
          frameProof &&
          frameHashes?.length === seg.frames &&
          meta.frameDigest === digestOf(frameHashes) &&
          (!sourceClock || !owners.length || usableReceipt)
        ) {
          const reusedLayers: SegmentLayerOutcomes = {}
          if (layerPlan) {
            const prefix = 'hyperframes.seg-' + String(seg.index).padStart(4, '0')
            for (const id of layerPlan.layers) {
              // 续用的段同样要过透明校验：帧数齐不等于「还是同一种捕获」，
              // 上一轮写成不透明、这一轮直接续用，合成会把整块画面当覆盖。
              const alphaProof = assertCapturedLayerAlpha(layerPlan, dir, id, seg.start, seg.frames)
              reusedLayers[id] = {
                archive: meta.layer?.[id]?.archive,
                dir: layerDirOf(dir, id),
                frames: seg.frames,
                logPath: join(opts.outDir, prefix + '.layer-' + id + '.log'),
                alphaProof
              }
            }
          }
          outcomes.push({
            reused: true,
            archive: meta.archive,
            exitCode: 0,
            signal: null,
            index: seg.index,
            startFrame: seg.start,
            endFrame: seg.end,
            frames: frameProof.count,
            dir,
            logPath,
            killed: null,
            waitingLockMs: 0,
            durationMs: 0,
            env: meta.env as FrameStageResult['renderEnv'],
            firstSha256: frameHashes[0]!,
            lastSha256: frameHashes[frameHashes.length - 1]!,
            ...(layerPlan ? { layer: reusedLayers } : {})
          })
          // An incomplete batch cannot replace even one owner's prefix.
          if (usableReceipt) adopt(usableReceipt, seg.end + 1)
          logs.push(text)
          continue
        }
      } catch (error) {
        if (!(error instanceof Error && /^E_PNG_(HEADER|TRUNCATED)/.test(error.message))) throw error
        process.emitWarning(dir + ': ' + error.message, { code: 'FG_SEGMENT_DAMAGED' })
      }
    }
    // 旧完成凭据不能跨越本次失败。中止后只复用已验证的完整段。
    rmSync(metaPath, { force: true })
    if (opts.envDrift) clearSegmentFrames(dir)
    const vehicleJob = owners.length
      ? vehicleCapturePage(
          artifact,
          seg.start,
          seg.end + 1,
          owners.flatMap(({ previous }) => previous),
          sourceClock
        )
      : undefined
    if (sourceClock && owners.length && !vehicleJob)
      throw new Error('E_DOMAIN_VEHICLE_CAPTURE: admitted capture page cannot transport its vehicle clock')
    let result: FrameStageResult
    try {
      const launchArgv = vehicleJob
        ? argv.map((arg) => (arg.startsWith(COMPOSITION_FLAG) ? COMPOSITION_FLAG + vehicleJob.page : arg))
        : argv
      assertCaptureArgv(artifact, launchArgv, vehicleJob ? [vehicleJob.page] : [])
      result = await capturePass(artifact, plan, opts, {
        argv: launchArgv,
        framesDir: dir,
        logPath,
        startFrame: seg.start,
        endFrame: seg.end,
        segment: seg.index
      })
    } finally {
      vehicleJob?.dispose()
    }
    const preparedVehicle = vehicleJob ? readReceipt(result.renderLog.text!, vehicleJob.nonce) : undefined
    if (vehicleJob && sourceClock && !preparedVehicle)
      throw new Error('E_DOMAIN_VEHICLE_CAPTURE: missing or invalid targeted clock receipt ' + logPath)
    if (vehicleJob && !preparedVehicle)
      process.emitWarning(
        logPath + ': vehicle receipt unavailable; the next segment will replay from a trusted prefix',
        {
          code: 'FG_VEHICLE_CHECKPOINT_UNAVAILABLE'
        }
      )
    logs.push(result.renderLog.text!)
    if (!layerSequenceState(dir, seg.frames).complete)
      throw new Error('E_SEGMENT_FRAME_COUNT: ' + dir + ' expected 1..' + seg.frames)
    const files = scanFrameFiles(dir)
    // 同一段的每一层都在这里抓齐（与整段同一批绝对帧）。
    const layerOutcomes = layerPlan
      ? await renderLayerPasses(
          artifact,
          plan,
          opts,
          layerPlan,
          dir,
          {
            index: seg.index,
            startFrame: seg.start,
            endFrame: seg.end,
            frames: seg.frames
          },
          range,
          commands
        )
      : null
    // 段元数据：下次续渲的判据（计划摘要 + 段边界 + 帧数 + 图层计划）
    const tempMeta = metaPath + '.tmp'
    writeFileSync(
      tempMeta,
      JSON.stringify(
        {
          planDigest,
          credentialDigest,
          logDigest: digestOf(result.renderLog.text!),
          archive: result.archives?.[0],
          cursor: result.archives?.[0] ? worldCursor(result.archives[0]) : null,
          layer: layerOutcomes,
          renderer: result.graphics?.[0]?.renderer ?? '',
          exitCode: result.exitCode,
          signal: result.signal,
          progressObserved: result.progressObserved,
          layersDigest: layerEvidence(layerPlan?.layers ?? [], dir, logPath),
          layerPlanDigest: layerPlan?.binding.layerPlanDigest ?? null,
          ...(vehicleJob && preparedVehicle
            ? {
                vehicleCaptureNonce: vehicleJob.nonce,
                vehicleContactDigest: contactDigest(preparedVehicle)
              }
            : {}),
          frameDigest: digestOf(result.frames.frameFileSha256),
          start: seg.start,
          end: seg.end,
          frames: files.length,
          ...(layerPlan && layerOutcomes
            ? {
                layerFrames: Object.fromEntries(layerPlan.layers.map((id) => [id, layerOutcomes[id]?.frames ?? 0]))
              }
            : {}),
          env: result.renderEnv
        },
        null,
        2
      ) + '\n'
    )
    renameSync(tempMeta, metaPath)
    if (preparedVehicle && continuation && result.progressObserved && result.killed === null && result.exitCode === 0) {
      adopt(preparedVehicle, seg.end + 1)
      for (const { checkpoint, adopted } of preparedVehicle) {
        const owner = owners.find(({ instancePath }) => instancePath === checkpoint.owner.instancePath)!
        continuation.seal(owner, checkpoint, result.renderLog.text!, adopted)
      }
    }
    outcomes.push({
      exitCode: result.exitCode,
      archive: result.archives?.[0],
      signal: result.signal,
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
      ...(layerOutcomes ? { layer: layerOutcomes } : {}),
      ...(result.frames.frameFileSha256?.[0] ? { firstSha256: result.frames.frameFileSha256[0] } : {}),
      ...(result.frames.frameFileSha256?.at(-1) ? { lastSha256: result.frames.frameFileSha256.at(-1) as string } : {})
    })
  }

  // 组装规范帧目录（硬链优先）：编号从段的全局帧号起算，整片覆盖时与一次跑完完全同序。
  // 同一批里同名 = 分段编号算错（必须失败）；盘上已有的同名 = 上一次运行的产物（续渲时替换）。
  const produced = new Set<string>()
  clearSegmentFrames(framesDir)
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

  // 合并日志：门禁读的是「整片那一份」日志，不能只看第一段。
  // 合并路径由**段明细**派生（不是「记着 push 过哪些」）：续渲段也有 logPath，
  // 只合并重渲段会让 framesCompleted 只含最后一段，日志类判据因证据缺失而假通过。
  const merged = segmentLogPaths(outcomes, existsSync)
  if (merged.missing.length) throw new Error('E_SEGMENT_LOG_MISSING: ' + merged.missing.join(','))
  const combined = logs.join('\n')
  const logPath = join(opts.outDir, 'hyperframes.log')
  writeFileSync(logPath, combined)
  const assembled = scanFrames(framesDir)
  const requests = opts.requestsLogPath ? parseAccessLog(opts.requestsLogPath) : null
  const firstRun = outcomes[0] as SegmentRunOutcome
  const segmentEvents = logs.map((text, i) =>
    parseRenderMetaText(text, outcomes[i]!.reused ? outcomes[i]!.logPath : '')
  )
  if (outcomes.some((o) => digestOf(o.env) !== digestOf(firstRun.env))) throw new Error('E_SEGMENT_ENV_MISMATCH')
  const metaEvents = segmentEvents.flat()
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
    graphics: graphicsObservations(logText, ''),
    progressObserved: true,
    renderLog: { text: logText, path: logPath, patterns: scanLogPatterns(logText, logPath) },
    requests: requests ?? [],
    requestsAvailable: requests !== null,
    exitCode: firstRun.exitCode,
    signal: firstRun.signal,
    durationMs: outcomes.reduce((a, o) => a + o.durationMs, 0),
    totalTimeoutMs,
    killed: outcomes.find((o) => o.killed !== null)?.killed ?? null,
    waitingLockMs: outcomes.reduce((a, o) => a + o.waitingLockMs, 0),
    captureBackend: opts.captureBackend ?? 'alpha',
    stallGap: {
      ms: opts.stallGapMs ?? opts.derivedStallGapMs ?? plan.thresholds?.stallGapMs ?? DEFAULT_THRESHOLDS.stallGapMs,
      source:
        opts.stallGapMs !== undefined ? 'explicit' : opts.derivedStallGapMs !== undefined ? 'derived' : 'policy-default'
    },
    timingObserved: computeTimingObserved(framesDir, new Set(outcomes.map((o) => o.startFrame - base))),
    metaEvents,
    segmentEventCounts: segmentEvents.map((events) => events.length),
    archives: opts.workers === 1 && !opts.envDrift ? outcomes.map((o) => o.archive!) : undefined,
    themeViolations: parseThemeViolations(logText),
    renderCounts: parseRenderCounts(logText, ''),
    authoringDegraded: parseAuthoringDegraded(logText),
    ...(reported ? { timingReported: reported } : {})
  }
  return { first, launches: opts.launches, segments: outcomes, reusedWithoutLog: merged.missing }
}

/**
 * 对外入口：跑完真实渲染后补「合成时刻」结构事实。
 * 记录缺失时什么都不做——不为了能写记录而拦住出片（记录不是前置条件）。
 */
export async function renderArtifact(
  artifact: BuildArtifact,
  plan: RenderPlan,
  opts: SegmentRenderOptions
): Promise<SegmentRenderOutput> {
  assertCaptureOptions(opts)
  if (
    opts.recordBudgetBytes !== undefined &&
    (!Number.isSafeInteger(opts.recordBudgetBytes) || opts.recordBudgetBytes < 0)
  )
    throw new Error('E_CAPTURE_RECORD_BUDGET')
  if (opts.captureBackend !== undefined && opts.captureBackend !== 'alpha' && opts.captureBackend !== 'opaque')
    throw new Error('E_CAPTURE_OPTION: captureBackend must be alpha or opaque')
  const totalTimeoutMs =
    opts.totalTimeoutMs ?? plan.thresholds?.totalTimeoutMs ?? defaultTotalTimeoutMs(plan.durationFrames, plan.fps)
  const out = await renderArtifactInner(artifact, plan, {
    ...opts,
    totalTimeoutMs,
    deadline: Date.now() + totalTimeoutMs,
    launches: []
  })
  attachRenderFacts(artifact, plan, out)
  if (out.first.archives) {
    Object.assign(out, publishRun(opts.outDir, artifact, plan, out, opts.revision))
  }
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

/** Sample absolute times from the sealed page; a capture directory never sets the shutter window. */
async function renderExposureWindow(
  artifact: BuildArtifact,
  plan: RenderPlan,
  opts: CaptureTask,
  exposure: NonNullable<SegmentRenderOptions['exposure']>,
  exposurePage: string,
  base: string,
  window: Pick<SegmentPlanEntry, 'start' | 'frames'>
): Promise<ExposureSequenceResult> {
  const archives: CaptureArchive[] = []
  const renderSample = async (time: number, outPath: string, outputFrame: number, displayReference = false) => {
    // 每次采样建自己的临时目录，跑完只删它（不按固定名字删别人的产物）。
    const dir = mkdtempSync(join(opts.outDir, 'exposure-sample-'))
    const sampleFile = join(dirname(exposurePage), basename(dir) + '.html')
    let owned = false
    try {
      const html = readExposurePage(artifact, time, displayReference, outputFrame)
      if (!html) throw new Error('E_EXPOSURE_PAGE_UNBOUND')
      writeFileSync(sampleFile, html, { flag: 'wx' })
      owned = true
      const sampleArgv = buildHyperframesArgv({
        compositionFile: sampleFile,
        outDir: dir,
        fps: plan.fps,
        compositionWidth: plan.compositionWidth,
        compositionHeight: plan.compositionHeight,
        workers: opts.workers,
        envDrift: opts.envDrift,
        range: { startFrame: 0, endFrame: 0 }
      })
      // 每次采样自己的日志（不复用固定名字：并发/重试时两份日志会互相覆盖，事后无法归因），
      // 失败也走 finally 清掉这次采样的目录，成功才交给累加。
      const logPath = join(base, basename(dir) + '.log')
      assertCaptureArgv(artifact, sampleArgv, [sampleFile])
      const captured = await capturePass(
        artifact,
        plan,
        displayReference ? { ...opts, captureBackend: 'alpha' } : opts,
        {
          argv: sampleArgv,
          framesDir: dir,
          logPath,
          sample: time,
          displayReference,
          outputFrame,
          startFrame: 0,
          endFrame: 0
        }
      )
      if (captured.killed !== null || captured.exitCode !== 0 || captured.frames.count !== 1)
        throw new Error('E_EXPOSURE_CAPTURE: ' + logPath)
      if (captured.archives) archives.push(...captured.archives)
      copyFileSync(join(dir, 'frame_000001.png'), outPath)
    } finally {
      if (owned) rmSync(sampleFile, { force: true })
      rmSync(dir, { recursive: true, force: true })
    }
  }
  const sequence = await captureExposureFrameSequence({
    fps: plan.fps,
    width: plan.compositionWidth,
    height: plan.compositionHeight,
    frames: window.frames,
    firstFrame: window.start,
    shutter: exposure.shutter,
    scaleAt: (absolute) => exposureScale(artifact, absolute),
    shot: exposure.shot,
    hardCuts: plan.cuts.filter((c) => c.kind === 'hard').map((c) => c.frame),
    samples: exposure.samples,
    authorized: exposure.authorized,
    workers: opts.workers,
    outDir: base,
    renderSample,
    ...(hasDisplayReferencePage(artifact)
      ? {
          renderDisplayReference: (frame, path) => renderSample(frame, path, frame, true)
        }
      : {})
  })
  if (opts.workers === 1 && !opts.envDrift && !matchesExposure(artifact, archives, sequence.plans))
    throw Error('E_SELECTION_EXPOSURE: missing sample evidence')
  return { ...sequence, archives }
}

/** Execution partitions select outputs, never the coverage of an optical shutter. */
function assertExposurePartitions(plan: RenderPlan, segments: readonly SegmentPlanEntry[]): void {
  const ids = new Set<number>()
  let next = segments[0]?.start
  for (const part of segments) {
    if (
      !Number.isSafeInteger(part.index) ||
      part.index < 0 ||
      ids.has(part.index) ||
      !Number.isSafeInteger(part.start) ||
      part.start < 0 ||
      part.start !== next ||
      !Number.isSafeInteger(part.end) ||
      part.end < part.start ||
      part.end >= plan.durationFrames ||
      part.frames !== part.end - part.start + 1
    )
      throw new Error('E_EXPOSURE_PARTITION: expected contiguous, distinct, bounded output segments')
    ids.add(part.index)
    next = part.end + 1
  }
}

type ShutterReceipt = {
  version: 1
  request: string
  pngDigest: string
  archives: CaptureArchive[]
  plans: ExposureSequenceResult['plans']
}

function matchesExposure(artifact: BuildArtifact, archives: CaptureArchive[], plans: ExposureSequenceResult['plans']) {
  const expected = plans.flatMap((plan) => {
    const samples = plan.times.map((time) => ({ output: plan.frame, time, display: false }))
    if (hasDisplayReferencePage(artifact)) samples.push({ output: plan.frame, time: plan.frame, display: true })
    return samples
  })
  return (
    expected.length === archives.length &&
    expected.every(({ output, time, display }, i) => {
      const a = archives[i]
      const template = readExposurePage(artifact, time, display, output)
      return (
        !!a &&
        !!template &&
        a.binding.outputFrame === output &&
        a.binding.sample === time &&
        a.binding.displayReference === display &&
        a.template.sha256 === sha256Hex(template) &&
        validArchive(a, artifact.hostHtmlDigest, a.job)
      )
    })
  )
}

function verifiedShutterFrames(
  dir: string,
  request: string,
  width: number,
  height: number,
  count: number,
  artifact: BuildArtifact,
  plans: ExposureSequenceResult['plans']
) {
  const meta = join(dir, 'shutter.meta.json')
  if (!existsSync(meta)) return undefined
  let body: Partial<ShutterReceipt> | null
  try {
    body = JSON.parse(readFileSync(meta, 'utf8')) as Partial<ShutterReceipt> | null
  } catch (error) {
    if (error instanceof SyntaxError) return undefined
    throw error
  }
  if (body?.version !== 1 || body.request !== request) return undefined
  if (
    !body.archives ||
    !body.plans ||
    digestOf(plans) !== digestOf(body.plans) ||
    !matchesExposure(artifact, body.archives, plans)
  )
    return undefined
  try {
    const frames = scanFrames(dir)
    const hashes = frames.frameFileSha256
    return hashes?.length === count &&
      frames.naming.first === 1 &&
      frames.naming.last === count &&
      frames.sizes.every((size) => size.width === width && size.height === height) &&
      digestOf(hashes) === body.pngDigest
      ? { hashes, archives: body.archives }
      : undefined
  } catch (error) {
    if (error instanceof Error && /^E_PNG_(HEADER|TRUNCATED)/.test(error.message)) return undefined
    throw error
  }
}

async function renderSegmentedExposure(
  artifact: BuildArtifact,
  plan: RenderPlan,
  opts: CaptureTask,
  exposure: NonNullable<SegmentRenderOptions['exposure']>,
  page: string,
  raw: SegmentRenderOutput,
  credentialDigest: string
): Promise<SegmentRenderOutput> {
  const { compositionWidth: width, compositionHeight: height } = plan
  const cuts = plan.cuts.filter((cut) => cut.kind === 'hard').map((cut) => cut.frame)
  const identity = digestOf({
    version: 1,
    credentialDigest,
    plan: capturePlanDigest(plan),
    // Read sealed in-memory template content, not a caller-supplied HTML path.
    page: readExposurePage(artifact, 0),
    displayReference: hasDisplayReferencePage(artifact) ? readExposurePage(artifact, 0, true) : null,
    settings: exposure,
    workers: opts.workers,
    envDrift: opts.envDrift,
    captureBackend: opts.captureBackend ?? 'alpha',
    hostVersion: HF_EXPECTED_VERSION
  })
  const covered = raw.segments.map((segment) => ({
    segment,
    plans: Array.from({ length: segment.frames }, (_, i) => {
      const frame = segment.startFrame + i
      return exposureCapturePlan(
        { frame, fps: plan.fps, shutter: exposure.shutter, shot: exposureShot(exposure.shot, frame, cuts) },
        exposure.samples,
        exposure.authorized,
        exposureScale(artifact, frame)
      )
    })
  }))
  const output: SegmentRunOutcome[] = []
  const archives: CaptureArchive[] = []
  for (const { segment, plans } of covered) {
    const request = digestOf({
      identity,
      from: segment.startFrame,
      to: segment.endFrame,
      env: segment.env
    })
    const dir = join(segment.dir, 'shutter-' + request)
    const previous =
      opts.resume && segment.reused
        ? verifiedShutterFrames(dir, request, width, height, segment.frames, artifact, plans)
        : undefined
    let hashes = previous?.hashes
    if (previous) archives.push(...previous.archives)
    const reused = hashes !== undefined
    if (!hashes) {
      // The normal segment retains its own receipt and source frames. Publish a
      // prevalidated shutter segment only after all its samples and frames succeed.
      if (existsSync(dir)) {
        const retired = join(mkdtempSync(join(segment.dir, '.shutter-replaced-')), 'shutter')
        renameSync(dir, retired)
        rmSync(join(retired, 'shutter.meta.json'), { force: true })
        clearSegmentFrames(retired)
      }
      const pending = mkdtempSync(join(segment.dir, '.shutter-working-'))
      try {
        const run = await renderExposureWindow(artifact, plan, opts, exposure, page, pending, {
          start: segment.startFrame,
          frames: segment.frames
        })
        if (digestOf(run.plans) !== digestOf(plans)) throw new Error('E_EXPOSURE_SEGMENT_OUTPUT: ' + segment.index)
        const frames = scanFrames(pending)
        hashes = frames.frameFileSha256
        if (
          hashes?.length !== segment.frames ||
          frames.naming.first !== 1 ||
          frames.naming.last !== segment.frames ||
          frames.sizes.some((size) => size.width !== width || size.height !== height)
        )
          throw new Error('E_EXPOSURE_SEGMENT_OUTPUT: ' + segment.index)
        const receipt: ShutterReceipt = {
          version: 1,
          request,
          pngDigest: digestOf(hashes),
          archives: run.archives ?? [],
          plans
        }
        archives.push(...receipt.archives)
        writeFileSync(join(pending, 'shutter.meta.json'), JSON.stringify(receipt) + '\n', { flag: 'wx' })
        renameSync(pending, dir)
      } catch (error) {
        // Keep the diagnostic logs, but never leave a ready marker or playable partial segment.
        if (existsSync(pending)) {
          rmSync(join(pending, 'shutter.meta.json'), { force: true })
          clearSegmentFrames(pending)
        }
        throw error
      }
    }
    output.push({
      ...segment,
      reused,
      dir,
      firstSha256: hashes[0]!,
      lastSha256: hashes[hashes.length - 1]!
    })
  }

  const dir = mkdtempSync(join(opts.outDir, 'exposure-'))
  let frames = 0
  try {
    for (const segment of output) {
      for (let frame = 1; frame <= segment.frames; frame++) {
        frames++
        linkOrCopy(join(segment.dir, 'frame_' + pad(frame) + '.png'), join(dir, 'frame_' + pad(frames) + '.png'))
      }
    }
  } catch (error) {
    rmSync(dir, { recursive: true, force: true })
    throw error
  }
  return { ...raw, segments: output, exposure: { dir, frames, archives, plans: covered.flatMap(({ plans }) => plans) } }
}

async function renderArtifactInner(
  artifact: BuildArtifact,
  plan: RenderPlan,
  opts: CaptureTask
): Promise<SegmentRenderOutput> {
  // 接纳：凭据必须存在且与盘上产物一致，否则这次捕获不成立——不起浏览器、不产生帧。
  const credential = admitCapture(artifact, plan)
  if (readWorldManifest(artifact) && (opts.workers !== 1 || opts.envDrift))
    throw Error('E_WORLD_CAPTURE: single worker without drift required')
  // 分层页与它的绑定在起浏览器之前验一遍；不看「凭据没报错」推断。
  const layerPlan = opts.layerCapture ? layerCapturePlanOf(artifact) : null
  if (opts.layerCapture && !layerPlan)
    throw new Error('E_LAYER_CAPTURE_UNBOUND: artifact carries no layer capture binding')
  if (layerPlan) {
    if (opts.captureBackend === 'opaque')
      throw new Error('E_LAYER_CAPTURE_OPAQUE: layered capture needs transparent surfaces (captureBackend alpha)')
    assertLayerEntries(layerPlan)
  }
  if (opts.exposure && layerPlan)
    throw new Error(
      'E_EXPOSURE_LAYER_ORDER: cannot compose separately graded layers at each exposure instant before averaging; ' +
        'use the composed page without layer-specific grading, or render the graded layers without exposure'
    )
  const exposurePage = opts.exposure ? readExposurePage(artifact) : undefined
  if (opts.exposure && !exposurePage)
    throw new Error('E_EXPOSURE_PAGE_UNBOUND: artifact carries no subframe page; recompile with subframe enabled')
  const framesDir = opts.framesDir ?? join(opts.outDir, 'frames')
  mkdirSync(framesDir, { recursive: true })

  // 捕获要素绑定：argv 的 --composition= 必须就是这份产物（否则等于用旧凭据抓新页面）。
  assertCaptureArgv(artifact, opts.argv)

  const segments = opts.segments ?? []
  if (segments.length) assertExposurePartitions(plan, segments)
  const sourceClock = opts.vehicleClock === undefined ? undefined : readVehicleCaptureClock(opts.vehicleClock, plan.fps)
  if (sourceClock) {
    if (opts.workers !== 1 || layerPlan || opts.exposure)
      throw new Error('E_DOMAIN_VEHICLE_CAPTURE: independent clock requires a single composed, unexposed worker')
    const owner = plan.components.find(
      ({ id, instancePath }) => id === 'shot.game-race' && instancePath === sourceClock.instancePath
    )
    const start = segments[0]?.start ?? 0
    const end = segments.at(-1)?.end ?? plan.durationFrames - 1
    if (!owner || owner.startFrame > end || owner.endFrame <= start)
      throw new Error('E_DOMAIN_VEHICLE_CAPTURE: clock requires an active admitted shot.game-race instance')
    if (segments.length > 1 && !opts.buildArgv)
      throw new Error('E_DOMAIN_VEHICLE_CAPTURE: independent clock requires actual segmented capture argv')
  }
  if (segments.length > 1) {
    const raw = await renderSegmented(
      artifact,
      plan,
      opts,
      segments,
      framesDir,
      credential.digest,
      layerPlan,
      sourceClock
    )
    if (opts.exposure && exposurePage) {
      assertCaptureComplete(raw.first)
      return renderSegmentedExposure(artifact, plan, opts, opts.exposure, exposurePage, raw, credential.digest)
    }
    return raw
  }

  const only = segments[0]
  const partial = only !== undefined && (only.start > 0 || only.end < plan.durationFrames - 1) ? only : undefined
  const argv =
    partial && opts.buildArgv
      ? withOutput(opts.buildArgv({ startFrame: partial.start, endFrame: partial.end }), framesDir)
      : opts.argv
  // 最终 spawn 用的 argv（可能来自 buildArgv）都要绑回产物
  assertCaptureArgv(artifact, argv)

  const singleStart = only?.start ?? 0
  const singleEnd = only?.end ?? plan.durationFrames - 1
  const continuation =
    opts.resume && opts.workers === 1 && !opts.exposure && !layerPlan
      ? vehicleContinuation(opts.outDir, plan, artifact, credential.digest, sourceClock)
      : undefined
  const owners =
    sourceClock || continuation
      ? plan.components
          .filter(
            ({ id, startFrame, endFrame }) =>
              id === 'shot.game-race' && startFrame <= singleEnd && endFrame > singleStart
          )
          .map(({ instancePath, startFrame, endFrame }) => {
            const owner = { instancePath, startFrame, endFrame }
            return { ...owner, previous: captureCheckpoints(undefined, continuation?.before(owner, singleStart) ?? []) }
          })
      : []
  const perform = async (args: string[], folder: string, logPath: string) => {
    const job = owners.length
      ? vehicleCapturePage(
          artifact,
          singleStart,
          singleEnd + 1,
          owners.flatMap(({ previous }) => previous),
          sourceClock
        )
      : undefined
    if (owners.length && !job)
      throw new Error('E_DOMAIN_VEHICLE_CAPTURE: admitted capture page cannot transport its vehicle clock')
    try {
      const actualArgv = job
        ? args.map((arg) => (arg.startsWith(COMPOSITION_FLAG) ? COMPOSITION_FLAG + job.page : arg))
        : args
      assertCaptureArgv(artifact, actualArgv, job ? [job.page] : [])
      const result = await capturePass(artifact, plan, opts, {
        argv: actualArgv,
        framesDir: folder,
        logPath,
        startFrame: only?.start,
        endFrame: only?.end
      })
      if (job && result.exitCode === 0 && result.killed === null) {
        const prepared = vehicleReceiptsIn(
          result.renderLog.text!,
          job.nonce,
          singleStart,
          singleEnd + 1,
          {
            outputFps: plan.fps,
            sourceClock
          },
          owners
        )
        if (!prepared) throw new Error('E_DOMAIN_VEHICLE_CAPTURE: missing or invalid targeted clock receipt ' + logPath)
        if (continuation && result.progressObserved && result.frames.count === singleEnd + 1 - singleStart)
          for (const { checkpoint, adopted } of prepared)
            continuation.seal(
              owners.find(({ instancePath }) => instancePath === checkpoint.owner.instancePath)!,
              checkpoint,
              result.renderLog.text!,
              adopted
            )
      }
      return result
    } finally {
      job?.dispose()
    }
  }
  const first = await perform(argv, framesDir, join(opts.outDir, 'hyperframes.log'))

  // 单段/整片也走同一套分层捕获（与分段同一口径，只是段号固定 0、目录是整片帧目录）。
  const singleLayerOutcomes =
    layerPlan && first.killed === null && first.exitCode === 0
      ? await renderLayerPasses(
          artifact,
          plan,
          opts,
          layerPlan,
          framesDir,
          {
            index: only?.index ?? 0,
            startFrame: singleStart,
            endFrame: singleEnd,
            frames: Math.max(0, singleEnd - singleStart + 1)
          },
          // 整片渲染没有 --start/--end；只有 --range 的部分渲染才传区间（与整段 argv 同口径）。
          partial ? { startFrame: partial.start, endFrame: partial.end } : undefined
        )
      : null
  // 曝光采样（逐**曝光**渲染 + 预乘累加）。默认无——没给 opts.exposure 时这段不执行。
  // 采样页**只从本次产物读**（`readExposurePage`），不接受调用方传路径：传路径就可能拿上一轮的页
  // 渲这一轮的片子，而两条页的差异恰好只在绘制时间口径上，肉眼与凭据都看不出来。
  // --start/--end 只选单帧，精确采样时刻由编译器绑定的模板写入。
  let exposureOutcome: ExposureSequenceResult | null = null
  if (opts.exposure && exposurePage && first.killed === null && first.exitCode === 0) {
    exposureOutcome = await renderExposureWindow(
      artifact,
      plan,
      opts,
      opts.exposure,
      exposurePage,
      mkdtempSync(join(opts.outDir, 'exposure-')),
      { start: singleStart, frames: Math.max(0, singleEnd - singleStart + 1) }
    )
  }
  const firstSegmentHash = exposureOutcome
    ? sha256Hex(readFileSync(join(exposureOutcome.dir, 'frame_' + pad(1) + '.png')))
    : first.frames.frameFileSha256?.[0]
  const lastSegmentHash = exposureOutcome
    ? exposureOutcome.frames === 1
      ? firstSegmentHash
      : sha256Hex(readFileSync(join(exposureOutcome.dir, 'frame_' + pad(exposureOutcome.frames) + '.png')))
    : first.frames.frameFileSha256?.at(-1)
  // Segment paths and endpoint hashes must identify the same sequence. The top-level
  // first capture keeps its own raw frame evidence even when exposure is delivered.
  const segmentOutcomes: SegmentRunOutcome[] = [
    {
      index: only?.index ?? 0,
      exitCode: first.exitCode,
      archive: first.archives?.[0],
      signal: first.signal,
      startFrame: singleStart,
      endFrame: singleEnd,
      frames: exposureOutcome?.frames ?? first.frames.count,
      dir: exposureOutcome?.dir ?? framesDir,
      logPath: first.renderLog.path,
      killed: first.killed,
      waitingLockMs: first.waitingLockMs,
      durationMs: first.durationMs,
      env: first.renderEnv,
      ...(singleLayerOutcomes ? { layer: singleLayerOutcomes } : {}),
      ...(firstSegmentHash ? { firstSha256: firstSegmentHash } : {}),
      ...(lastSegmentHash ? { lastSha256: lastSegmentHash } : {})
    }
  ]

  // 第一次渲染被 watchdog kill 或没出帧时，自比对没有比较对象：不再起第二个 browser
  const wantSelfCompare =
    (opts.selfCompare ?? plan.reproStrategy === 'self-compare') && first.killed === null && first.frames.count > 0
  if (!wantSelfCompare)
    return {
      first,
      launches: opts.launches,
      segments: segmentOutcomes,
      reusedWithoutLog: [],
      ...(exposureOutcome ? { exposure: exposureOutcome } : {})
    }

  // D8〔建议默认〕：self-compare = 第二次渲染（新 browser 实例），比较文件字节
  const secondDir = join(opts.outDir, 'run-b', 'frames')
  mkdirSync(secondDir, { recursive: true })
  const secondArgv = argv.map((a) => (a.startsWith('--output=') ? '--output=' + secondDir : a))
  const secondRun = await perform(secondArgv, secondDir, join(opts.outDir, 'run-b', 'hyperframes.log'))
  return {
    first,
    second: secondRun,
    secondHashes: secondRun.frames.frameFileSha256 ?? [],
    launches: opts.launches,
    segments: segmentOutcomes,
    reusedWithoutLog: [],
    ...(exposureOutcome ? { exposure: exposureOutcome } : {})
  }
}
