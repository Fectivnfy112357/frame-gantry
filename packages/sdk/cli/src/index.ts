import { readFileSync, existsSync, realpathSync } from 'node:fs'
import { resolve, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { refuseOrRun, parseCaptureBackend, loadTheme } from '@framegantry/sdk'
import { formatGateError } from '@framegantry/gates'
import { RefuseError, readCaptureCredential } from '@framegantry/schema'
import { compileAssembly } from '@framegantry/compiler'
import { buildHyperframesArgv, renderArtifact } from '@framegantry/runtime'
import type { Entry, GateId } from '@framegantry/schema'

export interface ParsedArgs {
  entry: Entry
  projectPath: string | null
  stdin: boolean
  outDir: string
  workers: number
  envDrift: boolean
  json: boolean
  theme: string | null
  format: 'png-sequence' | 'mp4' | null
  backend: 'chrome-swiftshader' | 'chrome-gpu' | null
  renderMode: 'standard' | 'no-3d' | null
  workersDriftNote: string | null
  allowUnverified: boolean
  registerBaseline: string | null
  candidateVersion: string | null
  fixedHostname: boolean
  noForce: boolean
  unsafeTestFlags: boolean
  stallGapMs?: number
  /** B2：`--range` 原样传给 SDK（帧号依赖计划时长，解析在 run() 内） */
  rangeText: string | null
  /** B2：`--segments` 原样传（逗号分隔的区间） */
  segmentsText: string | null
  /** B8：采集后端 */
  captureBackend: 'alpha' | 'opaque' | null
  /** B8：alpha 帧数预算 */
  frameBudget: number | null
  help: boolean
  selfCompare?: boolean
  lintStub: boolean
  fakeClock: boolean
  faults: string[]
  dropFlags: string[]
  forced: Array<{ gateId: GateId; reason: string; operator: string }>
  skipProbe: boolean
  probeNoWebgl: boolean
  probeWebgl1Only: boolean
  reproStrategy?: 'self-compare' | 'registered-baseline' | 'none'
  strictIsolation: boolean
  accessLogPath: string | null
  contractTestsPath: string | null
  lintWaiversPath: string | null
  overrideReasonsPath: string | null
  waiversPath: string | null
  baselineId: string | null
  regressionReportPath: string | null
  /** 项目级自定义组件根（可重复；相对路径按 cwd 解析） */
  componentRoots: string[]
  /** 项目级自定义原语模块（可重复；相对路径按 cwd 解析） */
  primitiveModules: string[]
  /** 候选装配图（QP2）：独立版本线的输入，与 --project/--stdin 互斥 */
  assemblyPath: string | null
}

const ENTRIES: Entry[] = ['declare', 'preflight', 'probe', 'render', 'full']

/**
 * `--help`：参数面的唯一人读处（B5 要求 `--stall-gap` 可见，B9 要求写清
 * 「render 不跑 PUB 段」与「项目级根不进索引」）。
 */
export const HELP_TEXT = [
  'usage: framegantry <declare|preflight|probe|render|full> --project <file.json> | --stdin',
  '',
  'entries:',
  '  declare    只做输入结构检查（G1/G2/G3）',
  '  preflight  加组件契约与资产（不渲染）：G1–G7/G9/G10/G11',
  '  probe      探针 + 就绪（G8）',
  '  render     出片：A/B 段 + 渲染 + 帧级判据；**不跑 PUB 段**（G25/G27/G28/G29/G30/G31），要发布判定用 full',
  '  full       出片 + 交付判定（含 PUB 段）',
  '',
  'render / film:',
  '  --format <png-sequence|mp4>   输出形态（缺省 png-sequence；mp4 走同一份编码参数）',
  '  --range <a:b|n|a:>            只渲这一段（帧号，含末帧）；切点须落段落边界或转场中点',
  '  --segments <a:b,b:c,...>      有序不重叠的分段；产出 segments.json（同样要求切点对齐）',
  '  --stall-gap <ms>              静默判定间隔；缺省按段推导 clamp(段帧数/fps×10, 45000, 600000)',
  '  --capture-backend <alpha|opaque> 采集后端（opaque 不适用 alpha 帧数预算；开关不得改像素）',
  '  --frame-budget <n>            alpha 采集的帧数预算：单段超过就在预算处切段',
  '',
  'project root:',
  '  --components-dir <dir>        项目级组件根（可重复）；**不进索引**，因此不受 PUB-INDEX-STALE 约束',
  '  --primitive <file>            项目级自定义原语模块（可重复）',
  '  --assembly <file>             候选装配图（独立版本 qpa/1.0.0）；只做 render|preflight，不跑发布门禁',
  '',
  'assembly: 成功也只返回 12（候选链不产生发布合格结论）；图不可解释返回 11（F3），旗标/外层形状错误返回 20',
  '',
  'inspect（显式诊断，不是 Entry）: framegantry inspect --media <film.mp4> [--out <runDir>]',
  '  --structure <record.json>     读内部结构记录（缺省读 <out>/internal/structure-record.json）',
  '  --credential <file.json>      黑场凭证（可重复）；只豁免与之匹配的区间，分母仍是全片',
  '  --preset <file.json>          对照预设（可重复）；口径未证明等价时只报「不可比」',
  '  --expected-black <file.json>  作者自标黑场（只标注不豁免）  --step <n> --max-frames <n>',
  '  退出码：0 体检完成；20 用法错；13 成片不可解码（不是 0）',
  '',
  'other: --out <dir> --workers <n> --json --theme <id> --baseline <id> --register-baseline <id>',
  ''
].join('\n')

export function parseArgs(argv: string[]): ParsedArgs {
  const a: ParsedArgs = {
    entry: 'full',
    projectPath: null,
    stdin: false,
    outDir: '',
    workers: 1,
    envDrift: false,
    json: false,
    theme: null,
    format: null,
    backend: null,
    renderMode: null,
    workersDriftNote: null,
    allowUnverified: false,
    registerBaseline: null,
    candidateVersion: null,
    fixedHostname: false,
    noForce: false,
    unsafeTestFlags: false,
    rangeText: null,
    segmentsText: null,
    captureBackend: null,
    frameBudget: null,
    help: false,
    lintStub: false,
    fakeClock: false,
    faults: [],
    dropFlags: [],
    forced: [],
    skipProbe: false,
    probeNoWebgl: false,
    probeWebgl1Only: false,
    strictIsolation: false,
    accessLogPath: null,
    contractTestsPath: null,
    lintWaiversPath: null,
    overrideReasonsPath: null,
    waiversPath: null,
    baselineId: null,
    regressionReportPath: null,
    componentRoots: [],
    primitiveModules: [],
    assemblyPath: null
  }
  let i = 0
  if (argv[0] && (ENTRIES as string[]).includes(argv[0])) {
    a.entry = argv[0] as Entry
    i = 1
  }
  let pendingForce: GateId | null = null
  for (; i < argv.length; i++) {
    const t = argv[i] as string
    const next = () => argv[++i]
    if (t === '--project') a.projectPath = next() ?? null
    else if (t === '--stdin') a.stdin = true
    else if (t === '--out') a.outDir = next() ?? ''
    else if (t === '--workers') a.workers = Number(next() ?? '1')
    else if (t === '--allow-env-drift') a.envDrift = true
    else if (t === '--json') a.json = true
    else if (t === '--no-color') continue
    else if (t === '--theme') a.theme = next() ?? null
    else if (t === '--format') a.format = (next() ?? 'png-sequence') as ParsedArgs['format']
    else if (t === '--backend') a.backend = (next() ?? 'chrome-swiftshader') as ParsedArgs['backend']
    else if (t === '--render-mode') a.renderMode = (next() ?? 'standard') as ParsedArgs['renderMode']
    else if (t === '--workers-drift-note') a.workersDriftNote = next() ?? null
    else if (t === '--allow-unverified') a.allowUnverified = true
    else if (t === '--register-baseline') a.registerBaseline = next() ?? null
    else if (t === '--candidate-version') a.candidateVersion = next() ?? null
    else if (t === '--fixed-hostname') a.fixedHostname = true
    else if (t === '--no-force') a.noForce = true
    else if (t === '--unsafe-test-flags') a.unsafeTestFlags = true
    else if (t === '--stall-gap') a.stallGapMs = Number(next() ?? '')
    else if (t === '--range') a.rangeText = next() ?? null
    else if (t === '--segments') a.segmentsText = next() ?? null
    else if (t === '--capture-backend') a.captureBackend = (next() ?? '') as ParsedArgs['captureBackend']
    else if (t === '--frame-budget') a.frameBudget = Number(next() ?? '')
    else if (t === '--help' || t === '-h') a.help = true
    else if (t === '--no-self-compare') a.selfCompare = false
    else if (t === '--stub-lint-clean') a.lintStub = true
    else if (t === '--fake-clock') a.fakeClock = true
    else if (t === '--probe-no-webgl') a.probeNoWebgl = true
    else if (t === '--probe-webgl1-only') a.probeWebgl1Only = true
    else if (t === '--inject') {
      const v = next()
      if (v) a.faults.push(v)
    } else if (t === '--drop-flag') {
      const v = next()
      if (v) a.dropFlags.push(v)
    } else if (t === '--force') pendingForce = (next() ?? null) as GateId | null
    else if (t === '--reason') {
      const r = next() ?? ''
      if (pendingForce) {
        a.forced.push({ gateId: pendingForce, reason: r, operator: process.env.USER ?? 'local' })
        pendingForce = null
      }
    } else if (t === '--skip-probe') a.skipProbe = true
    else if (t === '--strict-isolation') a.strictIsolation = true
    else if (t === '--access-log') a.accessLogPath = next() ?? null
    else if (t === '--contract-tests') a.contractTestsPath = next() ?? null
    else if (t === '--lint-waivers') a.lintWaiversPath = next() ?? null
    else if (t === '--override-reasons') a.overrideReasonsPath = next() ?? null
    else if (t === '--waivers') a.waiversPath = next() ?? null
    else if (t === '--baseline') a.baselineId = next() ?? null
    else if (t === '--regression-report') a.regressionReportPath = next() ?? null
    else if (t === '--components-dir') a.componentRoots.push(next() ?? '')
    else if (t === '--primitive') a.primitiveModules.push(next() ?? '')
    else if (t === '--assembly') a.assemblyPath = next() ?? null
    else if (t === '--repro') {
      const v = next()
      if (v === 'self-compare' || v === 'registered-baseline' || v === 'none') a.reproStrategy = v
    }
  }
  return a
}

const TEST_ONLY_FLAGS = [
  '--fake-clock',
  '--stub-lint-clean',
  '--inject',
  '--drop-flag',
  '--unsafe-test-flags',
  '--probe-no-webgl',
  '--probe-webgl1-only'
]

/** §3.1：测试专用开关只在 NODE_ENV=test 或显式 --unsafe-test-flags 下生效，生产入口拒绝。 */
export function usesTestFlags(argv: string[]): string[] {
  return TEST_ONLY_FLAGS.filter((f) => argv.includes(f))
}

function loadWaivers(path: string): Array<{
  subject: string
  approver: string
  expiresAtVersion: string
  gateId: GateId
  ruleId: string
  target?: string
}> {
  if (!existsSync(path)) throw new UsageError('E_USAGE', 'cannot read waivers: ' + path)
  const parsed = JSON.parse(readFileSync(path, 'utf8')) as unknown
  if (!Array.isArray(parsed)) throw new UsageError('E_USAGE', 'waivers file must be a JSON array: ' + path)
  return parsed as Array<{
    subject: string
    approver: string
    expiresAtVersion: string
    gateId: GateId
    ruleId: string
    target?: string
  }>
}

class UsageError extends Error {
  reason: string
  constructor(reason: string, message: string) {
    super(message)
    this.reason = reason
  }
}

export async function runDescribeCommand(argv: string[]): Promise<number> {
  const command = argv[0]
  if (command === 'describe') {
    let ns: string | undefined
    let json = false
    for (let i = 1; i < argv.length; i++) {
      const arg = argv[i]
      if (arg === '--json') json = true
      else if (arg === '--ns') {
        ns = argv[++i]
        if (!ns) throw new UsageError('E_USAGE', 'describe --ns requires a namespace')
      } else throw new UsageError('E_USAGE', 'unknown describe option: ' + arg)
    }
    const result = (await import('@framegantry/sdk')).describe(ns)
    process.stdout.write(
      json
        ? JSON.stringify(result) + '\n'
        : result.namespaces.map((x) => x.namespace + '.' + x.member + ' — ' + x.summary).join('\n') + '\n'
    )
    return 0
  }
  if (command === 'check') {
    if (argv.length !== 2) throw new UsageError('E_USAGE', 'usage: framegantry check <doc-file>')
    const path = resolve(argv[1] as string)
    if (!existsSync(path)) throw new UsageError('E_USAGE', 'cannot read doc: ' + path)
    const input = JSON.parse(readFileSync(path, 'utf8')) as unknown
    const result = (await import('@framegantry/sdk')).checkDoc(input)
    if (result.ok) {
      process.stdout.write('check: PASS kind=' + result.kind + '\n')
      return 0
    }
    for (const issue of result.errors)
      process.stdout.write('check: FAIL ' + issue.code + ' ' + issue.path + ': ' + issue.message + '\n')
    return 10
  }
  return -1
}

/**
 * `inspect`：显式诊断入口（QP4-03）。它不是 `Entry`，
 * 因此不占 Sheet 里的入口枚举、不改退出码语义：成功 0、用法错 20、成片不可解码 13。
 */
export async function runInspectCommand(argv: string[]): Promise<number> {
  let media: string | undefined
  let outDir: string | undefined
  let structure: string | undefined
  let json = false
  let step: number | undefined
  let maxFrames: number | undefined
  const credentialFiles: string[] = []
  const presetFiles: string[] = []
  let expectedBlackFile: string | undefined
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]
    if (arg === '--media') media = argv[++i]
    else if (arg === '--out') outDir = argv[++i]
    else if (arg === '--structure') structure = argv[++i]
    else if (arg === '--credential') credentialFiles.push(argv[++i] ?? '')
    else if (arg === '--preset') presetFiles.push(argv[++i] ?? '')
    else if (arg === '--expected-black') expectedBlackFile = argv[++i]
    else if (arg === '--step') step = Number.parseInt(argv[++i] ?? '', 10)
    else if (arg === '--max-frames') maxFrames = Number.parseInt(argv[++i] ?? '', 10)
    else if (arg === '--json') json = true
    else throw new UsageError('E_USAGE', 'unknown inspect option: ' + arg)
  }
  if (!media) throw new UsageError('E_USAGE', 'inspect requires --media <film.mp4>')
  const mediaPath = resolve(media)
  if (!existsSync(mediaPath)) throw new UsageError('E_USAGE', 'cannot read media: ' + mediaPath)
  const readJson = (file: string): unknown => {
    const at = resolve(file)
    if (!existsSync(at)) throw new UsageError('E_USAGE', 'cannot read ' + at)
    try {
      return JSON.parse(readFileSync(at, 'utf8')) as unknown
    } catch {
      throw new UsageError('E_USAGE', 'not JSON: ' + at)
    }
  }
  const { inspectFilm } = await import('@framegantry/sdk')
  type BlackIntervalCredential = import('@framegantry/sdk').BlackIntervalCredential
  type PresetRange = import('@framegantry/sdk').PresetRange
  const report = await inspectFilm({
    mediaPath,
    ...(outDir ? { outDir: resolve(outDir) } : {}),
    ...(structure ? { structureRecordPath: resolve(structure) } : {}),
    ...(credentialFiles.length > 0
      ? { credentials: credentialFiles.map((f) => readJson(f) as BlackIntervalCredential) }
      : {}),
    ...(presetFiles.length > 0 ? { presets: presetFiles.map((f) => readJson(f) as PresetRange) } : {}),
    ...(expectedBlackFile
      ? {
          expectedBlack: (
            readJson(expectedBlackFile) as {
              expectedBlack?: Array<{ startFrame: number; endFrame: number; reason: string }>
            }
          )?.expectedBlack
        }
      : {}),
    ...(Number.isFinite(step) ? { step: step as number } : {}),
    ...(Number.isFinite(maxFrames) ? { maxFrames: maxFrames as number } : {})
  })
  if (json) process.stdout.write(JSON.stringify(report) + '\n')
  else {
    process.stdout.write(
      'coverage: ' +
        report.coverage.pct.toFixed(2) +
        '% (denominator=' +
        report.coverage.denominator +
        ', reference band ' +
        report.coverage.referenceBand.lower +
        '-' +
        report.coverage.referenceBand.upper +
        '% ' +
        (report.coverage.referenceBand.comparable ? 'comparable' : 'NOT comparable') +
        ')\n'
    )
    process.stdout.write('deviations: ' + String(report.deviations.filter((d) => !d.exempted).length) + '\n')
    for (const d of report.deviations) {
      if (d.exempted) continue
      process.stdout.write(
        '  frames ' +
          d.startFrame +
          '..' +
          d.endFrame +
          ' (' +
          d.tStartSec.toFixed(2) +
          's..' +
          d.tEndSec.toFixed(2) +
          's)' +
          (d.declared ? ' [declared, unverified]' : '') +
          '\n'
      )
    }
    for (const issue of report.credentialIssues)
      process.stdout.write('credential #' + issue.index + ': ' + issue.reason + '\n')
  }
  return 0
}

export async function main(argv: string[]): Promise<number> {
  try {
    const metaCode = await runDescribeCommand(argv)
    if (metaCode >= 0) return metaCode
    if (argv[0] === 'inspect') {
      try {
        return await runInspectCommand(argv.slice(1))
      } catch (err) {
        if (err instanceof UsageError) throw err
        // 成片不可解码/量不到：这是「体检没做成」，不是用法错，也不是 0。
        process.stderr.write('inspect failed: ' + (err instanceof Error ? err.message : String(err)) + '\n')
        return 13
      }
    }
    const args = parseArgs(argv)
    if (args.help) {
      process.stdout.write(HELP_TEXT ?? '')
      return 0
    }
    const testFlags = usesTestFlags(argv)
    if (testFlags.length > 0 && process.env.NODE_ENV !== 'test' && !args.unsafeTestFlags) {
      throw new UsageError(
        'E_TEST_FLAGS_IN_PRODUCTION',
        'test-only flags require NODE_ENV=test or --unsafe-test-flags: ' + testFlags.join(' ')
      )
    }
    // B5：--stall-gap 是正式参数，非法值走用法错误（20），**不得**静默回落到默认值
    if (
      args.stallGapMs !== undefined &&
      (!Number.isFinite(args.stallGapMs) || !Number.isInteger(args.stallGapMs) || args.stallGapMs <= 0)
    )
      throw new UsageError('E_STALL_GAP', '--stall-gap must be a positive integer (ms), got ' + String(args.stallGapMs))
    if (args.frameBudget !== null && (!Number.isInteger(args.frameBudget) || args.frameBudget <= 0))
      throw new UsageError(
        'E_FRAME_BUDGET',
        '--frame-budget must be a positive integer, got ' + String(args.frameBudget)
      )
    if (args.captureBackend !== null) {
      try {
        parseCaptureBackend(args.captureBackend)
      } catch (err) {
        throw new UsageError('E_CAPTURE_BACKEND', (err as Error).message)
      }
    }
    if (args.rangeText !== null && args.segmentsText !== null)
      throw new UsageError('E_USAGE', '--range and --segments are mutually exclusive')
    if (args.noForce && args.forced.length > 0) {
      throw new UsageError(
        'E_FORCE_DISABLED',
        '--no-force is set but ' + args.forced.length + ' forced gate(s) were requested'
      )
    }
    // Phase B：mp4 已由 L6 后处理支持；不支持的 backend/模式仍是 F3
    if (args.backend === 'chrome-gpu') {
      throw new RefuseError('E_BACKEND_GPU', {
        what: '--backend chrome-gpu',
        why: 'multi-backend output is a C3-only control path (architecture 8.3)',
        alternatives: ['--backend chrome-swiftshader']
      })
    }
    // §3.2：F2（needs-evidence）默认在交付路径降为 F1；--allow-unverified 是唯一的留痕出口，
    // 落地形式就是一次 G31 的 forcedGate（status 变 unverified，G31(3) 会再验一遍）。
    if (args.allowUnverified) {
      if (args.noForce)
        throw new UsageError('E_FORCE_DISABLED', '--allow-unverified cannot be combined with --no-force')
      if (!args.forced.some((f) => f.gateId === 'G31'))
        args.forced.push({
          gateId: 'G31',
          reason: '--allow-unverified (delivery recorded as unverified)',
          operator: process.env.USER ?? 'local'
        })
    }
    if (args.registerBaseline && args.baselineId) {
      throw new UsageError('E_USAGE', '--register-baseline and --baseline are mutually exclusive')
    }
    for (const id of [args.registerBaseline, args.baselineId]) {
      if (id && !/^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(id))
        throw new UsageError(
          'E_USAGE',
          'invalid baseline id: ' + id + ' (allowed: [A-Za-z0-9._-], must not start with punctuation)'
        )
    }

    // 候选装配（QP2）：独立版本线，与生产入口互斥；不跑发布门禁，成功也只返回 12。
    if (args.assemblyPath) {
      if (args.projectPath || args.stdin)
        throw new UsageError('E_USAGE', '--assembly cannot be combined with --project or --stdin')
      if (args.entry !== 'render' && args.entry !== 'preflight')
        throw new UsageError('E_USAGE', '--assembly supports entry render|preflight only, got ' + args.entry)
      if (args.componentRoots.length > 0 || args.primitiveModules.length > 0)
        throw new UsageError('E_USAGE', '--assembly cannot be combined with --components-dir/--primitive')
      if (args.rangeText !== null || args.segmentsText !== null)
        throw new UsageError('E_USAGE', '--assembly does not support --range/--segments yet')
      const assemblyFile = resolve(args.assemblyPath)
      if (!existsSync(assemblyFile)) throw new UsageError('E_USAGE', 'cannot read assembly: ' + assemblyFile)
      let doc: unknown
      try {
        doc = JSON.parse(readFileSync(assemblyFile, 'utf8')) as unknown
      } catch {
        throw new UsageError('E_USAGE', 'assembly file is not JSON: ' + assemblyFile)
      }
      const root = process.cwd()
      const toolchainRoot = fileURLToPath(new URL('../../../../', import.meta.url))
      const assemblyOut = resolve(args.outDir || join(root, 'out', 'assembly-' + Date.now()))
      const themeBase = (doc as { theme?: { base?: unknown } } | null)?.theme?.base
      const themeId = typeof themeBase === 'string' ? themeBase : ''
      // 图不可解释在这里抛 AssemblyRefusal（refuse -> 11）；外层形状/旗标错在更早处就返回 20。
      const compiled = await compileAssembly(doc, {
        root,
        outDir: assemblyOut,
        packagedComponentRoot: join(toolchainRoot, 'components'),
        toolchainRoot,
        theme: themeId ? loadTheme(root, themeId, toolchainRoot) : null,
        themeId
      })
      let frames = 0
      if (args.entry === 'render') {
        const framesDir = join(assemblyOut, 'frames')
        const argv = buildHyperframesArgv({
          compositionFile: compiled.artifact.entry,
          outDir: framesDir,
          fps: compiled.plan.fps,
          compositionWidth: compiled.plan.compositionWidth,
          compositionHeight: compiled.plan.compositionHeight,
          workers: args.workers,
          envDrift: args.envDrift
        })
        const rendered = await renderArtifact(compiled.artifact, compiled.plan, {
          root,
          outDir: assemblyOut,
          workers: args.workers,
          envDrift: args.envDrift,
          argv
        })
        frames = rendered.first.frames.count
      }
      const credential = readCaptureCredential(compiled.artifact)
      const assemblyPayload = {
        entry: 'assembly',
        requested: args.entry,
        exitCode: 12,
        frames,
        status: 'unverified',
        deliverable: false,
        assemblyVersion: compiled.doc.assemblyVersion,
        credentialDigest: credential?.digest ?? null,
        outDir: assemblyOut,
        note: 'candidate assembly line runs no release gates: a successful capture is not a qualified delivery'
      }
      if (args.json) process.stdout.write(JSON.stringify(assemblyPayload) + '\n')
      else {
        process.stdout.write(
          'assembly: ' +
            compiled.doc.assemblyVersion +
            ' components=' +
            compiled.interpretation.components.length +
            '\n'
        )
        process.stdout.write('credential: ' + (credential?.digest ?? 'none') + '\n')
        process.stdout.write('outDir: ' + assemblyOut + '\n')
      }
      return 12
    }
    let raw: string
    if (args.stdin) {
      raw = readFileSync(0, 'utf8')
    } else {
      if (!args.projectPath)
        throw new UsageError(
          'E_USAGE',
          'usage: framegantry <declare|preflight|probe|render|full> --project <file.json> | --stdin'
        )
      const projectPath = resolve(args.projectPath)
      if (!existsSync(projectPath)) throw new UsageError('E_USAGE', 'cannot read project: ' + projectPath)
      raw = readFileSync(projectPath, 'utf8')
    }
    const project = JSON.parse(raw) as Record<string, unknown>
    if (args.theme) project.theme = { ...(project.theme as object), base: args.theme }
    if (args.renderMode) project.renderMode = args.renderMode
    const outDir = resolve(args.outDir || join(process.cwd(), 'out', 'run-' + Date.now()))

    const result = await refuseOrRun(project, {
      root: process.cwd(),
      outDir,
      entry: args.entry,
      workers: args.workers,
      envDrift: args.envDrift,
      ...(args.stallGapMs !== undefined ? { stallGapMs: args.stallGapMs } : {}),
      ...(args.rangeText !== null ? { rangeText: args.rangeText } : {}),
      ...(args.segmentsText !== null ? { segmentsText: args.segmentsText } : {}),
      ...(args.captureBackend !== null ? { captureBackend: args.captureBackend } : {}),
      ...(args.frameBudget !== null ? { frameBudget: args.frameBudget } : {}),
      ...(args.strictIsolation ? { strictIsolation: true } : {}),
      ...(args.accessLogPath ? { accessLogPath: resolve(args.accessLogPath) } : {}),
      ...(args.contractTestsPath ? { contractTestsPath: resolve(args.contractTestsPath) } : {}),
      ...(args.lintWaiversPath ? { lintWaiversPath: resolve(args.lintWaiversPath) } : {}),
      ...(args.overrideReasonsPath ? { overrideReasonsPath: resolve(args.overrideReasonsPath) } : {}),
      ...(args.waiversPath ? { waivers: loadWaivers(resolve(args.waiversPath)) } : {}),
      ...(args.registerBaseline ? { registerBaseline: args.registerBaseline } : {}),
      ...(args.baselineId ? { baselineId: args.baselineId } : {}),
      ...(args.regressionReportPath ? { regressionReportPath: resolve(args.regressionReportPath) } : {}),
      ...(args.selfCompare !== undefined ? { selfCompare: args.selfCompare } : {}),
      ...(args.reproStrategy ? { reproStrategy: args.reproStrategy } : {}),
      lintStub: args.lintStub,
      faults: args.faults,
      dropFlags: args.dropFlags,
      forced: args.forced,
      skipProbe: args.skipProbe,
      ...(args.candidateVersion ? { candidateVersion: args.candidateVersion } : {}),
      ...(args.probeNoWebgl ? { probeNoWebgl: true } : {}),
      ...(args.probeWebgl1Only ? { probeWebgl1Only: true } : {}),
      ...(args.format ? { format: args.format } : {}),
      ...(args.componentRoots.length > 0 ? { componentRoots: args.componentRoots.map((p) => resolve(p)) } : {}),
      ...(args.primitiveModules.length > 0 ? { primitiveModules: args.primitiveModules.map((p) => resolve(p)) } : {})
    })

    const payload = {
      entry: result.entry,
      exitCode: result.exitCode,
      frames: result.framesCount,
      status: result.fingerprint?.status ?? null,
      baseline: result.baselineRegistered ?? null,
      delivery: result.deliveryPath ?? null,
      // 0 只用于交付合格；非交付入口即便全绿也是 12
      deliverable: result.exitCode === 0,
      verdicts: result.verdicts.map((v) => ({
        gateId: v.gateId,
        ruleId: v.ruleId,
        status: v.status,
        objectId: v.objectId,
        current: v.current,
        limit: v.limit,
        remediation: v.remediation,
        evidence: v.evidence
      })),
      outDir,
      reports: { verdicts: 'verdicts.json', fingerprint: 'fingerprint.json', manifest: 'run-manifest.json' }
    }
    if (args.json) {
      process.stdout.write(JSON.stringify(payload) + '\n')
    } else {
      // §3.1 退出码 10 要求「每个 GateError 一行，按 7.3 模板」——直接复用 formatGateError
      for (const v of result.verdicts) {
        if (v.status === 'pass') continue
        process.stdout.write(formatGateError(v) + '\n')
      }
      process.stdout.write('outDir: ' + outDir + '\n')
    }
    return result.exitCode
  } catch (err) {
    const e = err as { reason?: string; code?: string; name?: string; message?: string }
    if (err instanceof UsageError) {
      process.stderr.write('usage error: ' + err.message + '\n')
      return 20
    }
    // 组件 id 冲突是「这份输入不支持」而不是打错字：按 F3 拒绝执行（11），并保留可执行的改法
    if (e.code === 'E_COMPONENT_ID_CONFLICT') {
      process.stderr.write('refused: ' + (e.message ?? '') + '\n')
      return 11
    }
    // §3.12：SdkError（E_PROJECT_SHAPE / E_SCHEMA_UNKNOWN_FIELD）是用法错误 → 20
    if (e.name === 'SdkError' || (e.code ?? '').startsWith('E_')) {
      process.stderr.write('usage error: ' + (e.code ?? 'E_SDK') + ': ' + (e.message ?? '') + '\n')
      return 20
    }
    if (e.name === 'RefuseError' || e.reason) {
      process.stderr.write('refused: ' + (e.message ?? e.reason) + '\n')
      return 11
    }
    process.stderr.write('internal error: ' + (e.message ?? String(err)) + '\n')
    return 13
  }
}

// 直接执行判定要同时认三种落点：仓库里的 .ts、打包后的 .js、以及 npm bin shim（argv[1] 是 .bin/ 下的软链）。
// 用 realpath 与 import.meta.url 比，而不是匹配路径字符串：shim 路径不以 index.js 结尾，
// 只按后缀判会让装完的 CLI 静默退出 0（本轮实际踩到）。
const entryScript = (process.argv[1] ?? '').split('\\').join('/')
const invokedDirectly =
  entryScript.endsWith('/cli/src/index.ts') ||
  (() => {
    if (entryScript.length === 0) return false
    try {
      return realpathSync(process.argv[1] as string) === fileURLToPath(import.meta.url)
    } catch {
      return false
    }
  })()
if (invokedDirectly) void main(process.argv.slice(2)).then((c) => process.exit(c))
