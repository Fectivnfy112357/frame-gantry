import { readFileSync, existsSync } from 'node:fs'
import { resolve, join } from 'node:path'
import { refuseOrRun } from '@framegantry/sdk'
import { formatGateError } from '@framegantry/gates'
import { RefuseError } from '@framegantry/schema'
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
}

const ENTRIES: Entry[] = ['declare', 'preflight', 'probe', 'render', 'full']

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
    primitiveModules: []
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
    else if (t === '--stall-gap') a.stallGapMs = Number(next() ?? '45000')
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
    else if (t === '--repro') {
      const v = next()
      if (v === 'self-compare' || v === 'registered-baseline' || v === 'none') a.reproStrategy = v
    }
  }
  return a
}

const TEST_ONLY_FLAGS = [
  '--stall-gap',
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

export async function main(argv: string[]): Promise<number> {
  try {
    const args = parseArgs(argv)
    const testFlags = usesTestFlags(argv)
    if (testFlags.length > 0 && process.env.NODE_ENV !== 'test' && !args.unsafeTestFlags) {
      throw new UsageError(
        'E_TEST_FLAGS_IN_PRODUCTION',
        'test-only flags require NODE_ENV=test or --unsafe-test-flags: ' + testFlags.join(' ')
      )
    }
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

const invokedDirectly = process.argv[1] !== undefined && /cli\/src\/index\.ts$/.test(process.argv[1])
if (invokedDirectly) void main(process.argv.slice(2)).then((c) => process.exit(c))
