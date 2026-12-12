import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { digestOf, manifestKey } from '@framegantry/schema'
import type { Project, NormalizedProject, RenderPlan, BuildArtifact, GateVerdict, GateId } from '@framegantry/schema'
import { resolveProject } from '@framegantry/registry'
import type { ResolvedProject } from '@framegantry/registry'
import { compilePlan, resolveTheme } from '@framegantry/compiler'
import type { CompileFault } from '@framegantry/compiler'
import { runGates } from '@framegantry/gates'
import { buildHyperframesArgv } from '@framegantry/runtime'
import { registerAllGates } from '@framegantry/gates/all'
import { defineProject } from './define-project.ts'
import { normalizeProject } from '@framegantry/schema'
import { loadTheme } from './theme-load.ts'

const sdkToolchainRoot = fileURLToPath(new URL('../../../../', import.meta.url))

export interface CompileOptions {
  root: string
  outDir: string
  envDrift: boolean
  entry: 'declare' | 'preflight' | 'probe' | 'render' | 'full'
  gates: GateId[]
  reproStrategy?: 'self-compare' | 'registered-baseline' | 'none'
  faults?: CompileFault[]
  lintStub?: boolean
  dropFlags?: string[]
  workers?: number
  waivers?: Array<{ subject: string; approver: string; expiresAtVersion: string; gateId: GateId; ruleId: string }>
  forced?: Array<{ gateId: GateId; reason: string; operator: string }>
  /** 项目级自定义组件根（已由 CLI/调用者解析成绝对路径） */
  componentRoots?: readonly string[]
  /** 项目级自定义原语模块（已解析成绝对路径） */
  primitiveModules?: readonly string[]
  /** QP3-04：另出子帧页（默认不产）。只有内部运动模糊链需要。 */
  subframe?: boolean
}

export interface CompileResult {
  project: NormalizedProject
  resolved: ResolvedProject
  plan: RenderPlan
  artifact: BuildArtifact
  verdictsA: GateVerdict[]
  verdictsB: GateVerdict[]
  argv: string[]
  /** esbuild metafile 输入：G25⑦ 判宿主类是否被内联进组件包 */
  bundleInputs: Record<string, string[]>
  /** 组件 bundle 的 inline sourcemap：ctx.raw 的调用点映射（§2.5 的 file:line） */
  sourceMaps: Record<string, string>
}

export async function compile(input: unknown, opts: CompileOptions): Promise<CompileResult> {
  const project: Project = defineProject(input)
  const np = normalizeProject(project)
  const resolved = resolveProject(np.project, {
    root: opts.root,
    envDrift: opts.envDrift,
    gates: opts.gates,
    ...(opts.reproStrategy ? { reproStrategy: opts.reproStrategy } : {}),
    ...(opts.componentRoots && opts.componentRoots.length > 0 ? { componentRoots: opts.componentRoots } : {}),
    packagedComponentRoot: join(sdkToolchainRoot, 'components')
  })
  const themeRaw = loadTheme(opts.root, np.project.theme.base, sdkToolchainRoot)
  const theme = themeRaw
    ? resolveTheme(themeRaw, np.project.theme.overrides)
    : { id: np.project.theme.base, tokens: {} }
  mkdirSync(join(opts.outDir, 'frames'), { recursive: true })
  const side: { bundleInputs: Record<string, string[]>; sourceMaps?: Record<string, string> } = { bundleInputs: {} }
  const artifact = await compilePlan(
    resolved.plan,
    resolved.instances,
    resolved.manifests,
    {
      outDir: opts.outDir,
      repoRoot: opts.root,
      toolchainRoot: sdkToolchainRoot,
      componentDirs: resolved.componentDirs,
      theme,
      themeId: np.project.theme.base,
      ...(themeRaw?.fonts ? { themeFonts: themeRaw.fonts } : {}),
      ...(opts.primitiveModules && opts.primitiveModules.length > 0
        ? { primitiveModules: [...opts.primitiveModules] }
        : {}),
      ...(opts.faults ? { faults: opts.faults } : {}),
      // QP3-04：子帧页只由内部运动模糊链请求；默认不产。
      ...(opts.subframe ? { subframe: true } : {})
    },
    side
  )
  // moduleDigest 由落盘 bundle 回填；G4 会独立重算比对
  for (const c of resolved.plan.components) {
    const entry = artifact.componentClosure.find((e) => e.id === c.id && e.version === c.version)
    if (entry) c.moduleDigest = entry.moduleDigest
  }
  // artifact.planDigest 的契约是「整份 plan 的摘要（绑定落盘计划）」（fingerprint.ts §2.7 注释），
  // 而 moduleDigest 回填发生在 compilePlan 之后：不重算就会让 run-manifest 的 plan 摘要
  // 与落盘的 plan.json 对不上（Phase E 的交付包自洽核对暴露了这处陈旧摘要）。
  artifact.planDigest = digestOf(resolved.plan)

  registerAllGates()
  const componentDirs: Record<string, string> = {}
  for (const [k, v] of resolved.componentDirs) componentDirs[k] = v
  const slotsByPath: Record<string, Record<string, unknown>> = {}
  for (const inst of resolved.instances) slotsByPath[inst.instancePath] = inst.slots
  const baseCtx = {
    plan: resolved.plan,
    project: np.project,
    manifestSet: resolved.manifests,
    artifact,
    root: opts.root,
    packagedComponentRoot: join(sdkToolchainRoot, 'components'),
    workDir: opts.outDir,
    overrides: { forced: opts.forced ?? [], waivers: opts.waivers ?? [], envDrift: opts.envDrift },
    ...(opts.lintStub ? { lintStub: true } : {}),
    slotsByPath,
    componentDirs
  }
  const plannedArgv = buildHyperframesArgv({
    compositionFile: artifact.entry,
    outDir: join(opts.outDir, 'frames'),
    fps: resolved.plan.fps,
    compositionWidth: resolved.plan.compositionWidth,
    compositionHeight: resolved.plan.compositionHeight,
    workers: opts.workers ?? 1,
    envDrift: opts.envDrift,
    ...(opts.dropFlags && opts.dropFlags.length ? { faultInjection: { dropFlags: opts.dropFlags as never } } : {})
  })
  const verdictsA = await runGates('A', { ...baseCtx, stage: 'A' } as never)
  const verdictsB = await runGates('B', { ...baseCtx, argv: plannedArgv, stage: 'B' } as never)
  void digestOf
  void manifestKey
  return {
    project: np.project,
    resolved,
    plan: resolved.plan,
    artifact,
    verdictsA,
    verdictsB,
    argv: plannedArgv,
    bundleInputs: side.bundleInputs,
    sourceMaps: side.sourceMaps ?? {}
  }
}
