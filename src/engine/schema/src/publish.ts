import { z } from 'zod'
import type { Granularity, Modality } from './manifest.ts'

/** §3.3 RegistryIndex 的可执行形态（Phase C 交付物①）。 */
export interface RegistryIndexEntry {
  id: string
  version: string
  granularity: Granularity
  modality: Modality
  manifestDigest: string
  /** consumes 的有序列表：索引层不读全 manifest 也能判主题覆盖 */
  tokenSummary: string[]
  assetBytes: number
  licenseSummary: {
    redistributable: boolean
    kinds: string[]
    /** §4.3 G25⑤：许可出处（G26 退役后由索引消费） */ sources: string[]
  }
}

export interface RegistryIndex {
  indexVersion: string
  generatedAt: string
  entries: RegistryIndexEntry[]
}

/** §4.3 G25④：跨 ≥2 主题 × ≥2 题材的 contract test 报告。 */
export interface ContractTestRun {
  theme: string
  subject: string
  passed: boolean
  verdicts?: string[]
}

export interface ContractTestReport {
  componentId: string
  version: string
  runs: ContractTestRun[]
}

/** §2.5：themeOverrides 是 D 类（调用者提供），只记录比值与 digest，不设阈值。 */
export interface ThemeOverrideTrace {
  digest: string
  count: number
  perToken: Record<string, number>
  /** 架构 6.5 末段：每个 override 必须带 reason（缺 → 记录项） */
  reasons: Record<string, string>
}

/** §2.5：ctx.raw 运行期计数（X 类，注入的计数桩落盘 raw-calls.json）。计数缺失不得当 0。 */
export interface RawCallRecord {
  instancePath: string
  file: string
  line: number
  count: number
}

/** §4.3 G27② 的回归报告四项（顺序复渲 / 独立 seek / 规格核验 / Validator 全套）。 */
export interface RegressionItem {
  status: 'pass' | 'fail'
}
export interface NewDependency {
  name: string
  version: string
  license: string
}
/**
 * §4.3 G27② 的报告形态（可机器校验）。额外字段（notes / evidence）允许出现：
 * 报告是给人看的留痕，只约束判据会读的字段。
 */
export const regressionItemSchema = z.object({ status: z.enum(['pass', 'fail']) })

export const regressionReportSchema = z.object({
  status: z.enum(['pass', 'fail']),
  sequentialRerender: regressionItemSchema.optional(),
  seek: regressionItemSchema.optional(),
  spec: regressionItemSchema.optional(),
  validator: regressionItemSchema.optional(),
  // 许可字符串的「有没有」由 G27③ 判（空串是那个判据的输入，不是形态错误）
  newDependencies: z.array(z.object({ name: z.string(), version: z.string(), license: z.string() })).optional(),
  hostChains: z.array(z.string()).optional()
})

export interface RegressionReportShapeCheck {
  ok: boolean
  issues: string[]
}

/** G27 的第一道：形态不合法（含模板占位符）不得当成报告。 */
export function checkRegressionReportShape(raw: unknown): RegressionReportShapeCheck {
  const parsed = regressionReportSchema.safeParse(raw)
  if (parsed.success) return { ok: true, issues: [] }
  return {
    ok: false,
    issues: parsed.error.issues.slice(0, 6).map((i) => (i.path.join('.') || '<root>') + ': ' + i.message)
  }
}

export interface RegressionReport {
  status: 'pass' | 'fail'
  sequentialRerender?: RegressionItem
  seek?: RegressionItem
  spec?: RegressionItem
  validator?: RegressionItem
  /** §4.3 G27③：新增依赖必须记录包名/版本/许可字符串 */
  newDependencies?: NewDependency[]
  /** §4.3 G27④：宿主类依赖版本变更时报告必须含的链路（'3d' / 'pixi'） */
  hostChains?: string[]
}

/** §4.3 G25 的发布审计输入（B/X 混合；缺一项即对应子判据 needs-evidence）。 */
export interface PublishAudit {
  /** G25⑥/G27① 的 diff 基准：本地 main 的 HEAD（ref + commit 供报告与复核） */
  baseline: { available: boolean; ref?: string; commit?: string; diffFiles?: string[] }
  contractTests?: ContractTestReport[]
  /** esbuild metafile inputs：出现 node_modules/<宿主包> 即说明宿主类被内联进组件包 */
  bundleInputs?: Record<string, string[]>
  /** 源码里对 barrel / @framegantry/* 的导入（closure 静态检测） */
  barrelImports?: Record<string, string[]>
  /** §4.3 G27：lockfile 有变更时必须附的回归报告 */
  regressionReport?: RegressionReport
}

export const HOST_PACKAGES: ReadonlyArray<string> = ['three', 'pixi.js', 'gsap', 'hyperframes']

/**
 * 框架源码的根（G25⑥ 的判定对象）。
 *
 * M1 骨架搬迁把内核包与 SDK 从 packages/** 挪到 src/engine/** 与 src/sdk/**。判据读的是
 * **相对 main 的历史 diff**，老基准上的条目仍是 packages/ 前缀——只认新前缀会让「搬完以后
 * diff 里全是 src/… 、判据一条都匹配不上」变成静默变绿，所以新旧前缀都要认。
 *
 * 只认这两个新根，不写成裸的 'src/'：src/components/** 是组件库（合法的组件改动就在里面），
 * src/tooling/** 是脚本（搬迁前 tools/ 也不计入）。把整棵 src/ 都算成框架源码等于把判据从
 * 「改了多少框架源码」改成「改了多少文件」，那不是补前缀，是换判据。
 */
export const FRAMEWORK_SOURCE_PREFIXES: readonly string[] = ['packages/', 'src/engine/', 'src/sdk/']

/** G25⑥：为适配新题材改框架源码的次数 = 触及框架源码根的 diff 文件数（新旧两种前缀都识别）。 */
export function touchesPackages(files: readonly string[]): string[] {
  return files.filter((f) => FRAMEWORK_SOURCE_PREFIXES.some((p) => f.startsWith(p)))
}

/** G27①：lockfile 是否在本次变更里。 */
export function touchesLockfile(files: readonly string[]): boolean {
  return files.some((f) => /(^|\/)package-lock\.json$/.test(f))
}
