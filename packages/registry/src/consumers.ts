import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { FINGERPRINT_FIELDS, planSchema } from '@render-sdk/schema'

/**
 * §4.3 G25② 「每个字段至少有一个消费方」的常量表。
 *
 * 约束（§5.5 风险①）：禁止通配。表里逐字段写明门禁/校验器/fingerprint 的消费点，
 * 叶路径按 `a.b[]` 形式给出；manifest 新增字段而不更新本表 → G25/PUB-CONSUMER。
 */
export interface ConsumerEntry {
  field: string
  consumers: string[]
}

export const MANIFEST_CONSUMERS: ReadonlyArray<ConsumerEntry> = [
  { field: 'manifestVersion', consumers: ['G1/SCHEMA-VERSION', 'G30/PUB-VERSION-BREAK'] },
  { field: 'id', consumers: ['G4/COMP-IDENTITY', 'G23/ATTR', 'G25/PUB-INDEX'] },
  { field: 'version', consumers: ['G4/COMP-IDENTITY', 'G23/ATTR', 'G25/PUB-INDEX'] },
  { field: 'granularity', consumers: ['G4/COMP-NESTING', 'G2/SLOT', 'G25/PUB-INDEX'] },
  { field: 'modality', consumers: ['G11b/BACKEND-SELECT', 'G25/PUB-INDEX'] },
  { field: 'inputs[]', consumers: ['G2/SLOT'] },
  { field: 'inputs[].name', consumers: ['G2/SLOT-REQUIRED', 'G2/SLOT-TYPE'] },
  { field: 'inputs[].type', consumers: ['G2/SLOT-TYPE'] },
  { field: 'inputs[].required', consumers: ['G2/SLOT-REQUIRED'] },
  { field: 'inputs[].maxLength', consumers: ['G2/SLOT-MAXLEN'] },
  { field: 'inputs[].maxItems', consumers: ['G2/SLOT-MAXITEMS'] },
  { field: 'inputs[].range', consumers: ['G2/SLOT-RANGE'] },
  { field: 'inputs[].range[]', consumers: ['G2/SLOT-RANGE'] },
  { field: 'inputs[].enum[]', consumers: ['G2/SLOT-ENUM'] },
  { field: 'children', consumers: ['G4/COMP-NESTING'] },
  { field: 'children.allowedGranularity[]', consumers: ['G4/COMP-NESTING'] },
  { field: 'children.min', consumers: ['G4/COMP-CHILDREN-COUNT'] },
  { field: 'children.max', consumers: ['G4/COMP-CHILDREN-COUNT'] },
  { field: 'themeTokens.consumes[]', consumers: ['G3/THEME-CONSUMES', 'G29/PUB-THEME-LITERAL'] },
  { field: 'themeTokens.optional[]', consumers: ['G3/THEME-OPTIONAL'] },
  { field: 'assets[]', consumers: ['G5/ASSET'] },
  { field: 'assets[].path', consumers: ['G5/ASSET-PATH', 'G25/PUB-INDEX'] },
  { field: 'assets[].sha256', consumers: ['G5/ASSET-DIGEST'] },
  { field: 'assets[].bytes', consumers: ['G5/ASSET-BYTES', 'G25/PUB-INDEX'] },
  { field: 'assets[].required', consumers: ['G5/ASSET-REQUIRED', 'G9/REF-DECLARED-UNUSED'] },
  { field: 'assets[].kind', consumers: ['G5/ASSET-KIND', 'compiler/planAssets', 'fingerprint.assetDigest'] },
  // G26（许可准入）已于 2026-12-08 退役：许可字段不再由门禁判，但仍是索引摘要的输入。
  // license 可选后，null 会让叶子落在 'license' 本身（不再是 source/license/redistributable）
  { field: 'license', consumers: ['G25/PUB-INDEX(licenseSummary)'] },
  { field: 'license.source', consumers: ['G25/PUB-INDEX(licenseSummary.sources)'] },
  { field: 'license.license', consumers: ['G25/PUB-INDEX(licenseSummary.kinds)'] },
  { field: 'license.redistributable', consumers: ['G25/PUB-INDEX(licenseSummary.distributable)'] },
  { field: 'timing', consumers: ['G4/TIMING', 'G14/FRM'] },
  { field: 'timing.durationFrames', consumers: ['G4/TIMING', 'G14/FRM'] },
  { field: 'timing.cutPointsDeclared[]', consumers: ['G19/CUT'] },
  { field: 'timing.ease[]', consumers: ['G4/TIMING-EASE'] },
  { field: 'randomness.usesSeed', consumers: ['G14/FRM-DETERMINISM', 'fingerprint.seed'] },
  { field: 'randomness.notes', consumers: ['G14/FRM-DETERMINISM(记录项)'] },
  { field: 'acceptance', consumers: ['G18/DFR', 'G20/COL-REGION'] },
  { field: 'acceptance.maxStillFrames', consumers: ['G18/DFR'] },
  { field: 'acceptance.blackFrameAllowed', consumers: ['G18/BLK'] },
  { field: 'acceptance.readyTimeoutMs', consumers: ['G8/READY-TIMEOUT'] },
  { field: 'acceptance.colorDeviation.sampleRegions[]', consumers: ['G20/COL-REGION'] },
  { field: 'acceptance.colorDeviation.sampleRegions[].id', consumers: ['G20/COL-REGION'] },
  { field: 'acceptance.colorDeviation.sampleRegions[].frames', consumers: ['G20/COL-FRAMES'] },
  { field: 'acceptance.colorDeviation.sampleRegions[].frames[]', consumers: ['G20/COL-FRAMES'] },
  { field: 'acceptance.colorDeviation.sampleRegions[].rect', consumers: ['G20/COL-RECT'] },
  { field: 'acceptance.colorDeviation.sampleRegions[].rect.x', consumers: ['G20/COL-RECT'] },
  { field: 'acceptance.colorDeviation.sampleRegions[].rect.y', consumers: ['G20/COL-RECT'] },
  { field: 'acceptance.colorDeviation.sampleRegions[].rect.width', consumers: ['G20/COL-RECT'] },
  { field: 'acceptance.colorDeviation.sampleRegions[].rect.height', consumers: ['G20/COL-RECT'] },
  { field: 'acceptance.colorDeviation.sampleRegions[].expect', consumers: ['G20/COL-KIND'] },
  { field: 'acceptance.colorDeviation.sampleRegions[].expect.kind', consumers: ['G20/COL-KIND', 'G25/PUB-ACCEPTANCE'] },
  { field: 'acceptance.colorDeviation.sampleRegions[].expect.token', consumers: ['G20/COL-SOLID'] },
  { field: 'acceptance.colorDeviation.sampleRegions[].expect.from', consumers: ['G20/COL-RAMP'] },
  { field: 'acceptance.colorDeviation.sampleRegions[].expect.to', consumers: ['G20/COL-RAMP'] },
  { field: 'acceptance.colorDeviation.sampleRegions[].expect.tokens[]', consumers: ['G20/COL-PALETTE'] },
  { field: 'acceptance.colorDeviation.sampleRegions[].expect.maxOutOfPalette', consumers: ['G20/COL-PALETTE'] },
  { field: 'acceptance.colorDeviation.sampleRegions[].expect.reason', consumers: ['G20/COL-NOTJUDGED-REASON'] },
  { field: 'acceptance.colorDeviation.maxDelta', consumers: ['G20/COL-THRESHOLD'] },
  { field: 'acceptance.colorDeviation.space', consumers: ['G20/COL-SPACE'] },
  { field: 'acceptance.colorDeviation.metric', consumers: ['G20/COL-METRIC'] },
  { field: 'capabilities.requiresWebGL', consumers: ['G11b/WEBGL', 'plan.envRequirement'] },
  { field: 'capabilities.requiresThree', consumers: ['G11b/THREE', 'plan.envRequirement'] },
  { field: 'capabilities.requiresPixi', consumers: ['G11b/PIXI', 'plan.envRequirement'] },
  { field: 'capabilities.perFrameRender', consumers: ['G14/FRM'] },
  { field: 'drawContract.perFrameRender', consumers: ['G14/FRM-DRAW'] },
  { field: 'drawContract.awaitReady', consumers: ['G8/READY'] },
  { field: 'drawContract.deterministic', consumers: ['G14/FRM-DETERMINISM'] },
  { field: 'failureHints', consumers: ['G23/ATTR-REMEDIATION'] }
]

/** failureHints 是开放 Record，按整字段算一个叶子，不展开动态键。 */
const OPAQUE_PATHS = ['failureHints']

function collectLeaves(value: unknown, path: string, out: string[]): void {
  if (Array.isArray(value)) {
    if (value.length === 0) {
      out.push(path + '[]')
      return
    }
    for (const v of value) collectLeaves(v, path + '[]', out)
    return
  }
  if (value !== null && typeof value === 'object') {
    const keys = Object.keys(value as Record<string, unknown>)
    if (keys.length === 0) {
      out.push(path)
      return
    }
    for (const k of keys) {
      const child = path ? path + '.' + k : k
      if (OPAQUE_PATHS.includes(child)) {
        out.push(child)
        continue
      }
      collectLeaves((value as Record<string, unknown>)[k], child, out)
    }
    return
  }
  out.push(path)
}

export interface ConsumerViolation {
  ruleId: string
  field: string
  message: string
}

const TABLE = new Map(MANIFEST_CONSUMERS.map((e) => [e.field, e.consumers]))

export function collectManifestLeaves(m: Record<string, unknown>): string[] {
  const out: string[] = []
  collectLeaves(m, '', out)
  return [...new Set(out)].sort()
}

/** G25②：字段必须有消费方（常量表机械核对，不做人工判断）。 */
export function checkFieldConsumers(m: Record<string, unknown>): ConsumerViolation[] {
  const out: ConsumerViolation[] = []
  for (const leaf of collectManifestLeaves(m)) {
    if (TABLE.has(leaf)) continue
    out.push({
      ruleId: 'G25/PUB-CONSUMER',
      field: leaf,
      message: 'field ' + leaf + ' has no registered consumer (gate / validator / fingerprint)'
    })
  }
  return out
}

/**
 * 消费方字符串必须落到「真实规则或符号」上（§14 的反自证要求）。
 *
 * 只查「字段在表里」等于允许随便写一个字符串满足 G25②：登记表是自报，没有第二处复核。
 * 这里按前缀把字符串解析到具体命名空间，逐个核对它是否真的存在：
 *   - `G<编号>/<子判据>`  → 编号必须在 packages/gates/src/registry.ts 的 GATE_IDS 里；
 *   - `plan.<字段>`         → 必须在 planSchema 的顶层字段里；
 *   - `fingerprint.<字段>`  → 必须在 FINGERPRINT_FIELDS 里；
 *   - `compiler/<符号>`    → 必须在 packages/compiler 的源码里出现（词边界）；
 *   - 其它形态              → 必须在仓库语料里逐字出现（规则 id 或标识符）。
 * 语料排除本文件自身：表的文字不能证明表里的东西存在。
 */
const GATE_REF = /^G\d+[a-z]?\//
// 语料不含 tests：测试里的字符串（尤其是本校验自己的反例）不能证明消费方在产物里真实存在
const CORPUS_DIRS = ['packages', 'components', 'tools']
const CORPUS_SKIP = new Set(['packages/registry/src/consumers.ts'])

interface ResolveContext {
  gateIds: Set<string>
  planFields: Set<string>
  fingerprintFields: Set<string>
  corpus: string
  compilerCorpus: string
}

function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^$${}()|[\]\\]/g, '\\$&')
}

function collectTree(root: string, rel: string, into: string[]): void {
  for (const name of readdirSync(join(root, rel))) {
    if (name === 'node_modules' || name === 'out' || name === '.git') continue
    const child = rel + '/' + name
    if (CORPUS_SKIP.has(child)) continue
    const st = statSync(join(root, child))
    if (st.isDirectory()) collectTree(root, child, into)
    else if (/\.(ts|mts|js|mjs|cjs|json|md)$/.test(name)) into.push(child)
  }
}

function buildResolveContext(root: string): ResolveContext | { error: string } {
  const registryPath = join(root, 'packages/gates/src/registry.ts')
  if (!existsSync(registryPath)) return { error: 'gate registry unreadable at ' + registryPath }
  const gateIds = new Set(
    [...readFileSync(registryPath, 'utf8').matchAll(/'(G\d+[a-z]?)'/g)].map((m) => m[1] as string)
  )
  const files: string[] = []
  for (const dir of CORPUS_DIRS) if (existsSync(join(root, dir))) collectTree(root, dir, files)
  const corpus = files.map((f) => readFileSync(join(root, f), 'utf8')).join('\n')
  const compilerFiles: string[] = []
  if (existsSync(join(root, 'packages/compiler/src'))) collectTree(root, 'packages/compiler/src', compilerFiles)
  const compilerCorpus = compilerFiles.map((f) => readFileSync(join(root, f), 'utf8')).join('\n')
  return {
    gateIds,
    planFields: new Set(Object.keys(planSchema.shape)),
    fingerprintFields: new Set(FINGERPRINT_FIELDS as ReadonlyArray<string>),
    corpus,
    compilerCorpus
  }
}

/** 解析不到就返回原因；解析得到返回 null。 */
export function unresolvableConsumer(consumer: string, ctx: ResolveContext): string | null {
  const primary = consumer.split('(')[0]!.trim()
  if (GATE_REF.test(primary)) {
    // G11 拆段后写作 G11a/G11b/G11c：基号必须在 GATE_IDS 里，段后缀必须真的在仓库里出现过
    const ref = /^(G\d+)([a-z]?)\//.exec(primary) as RegExpExecArray
    const base = ref[1] as string
    const suffix = ref[2] ?? ''
    if (!ctx.gateIds.has(base)) return 'references gate ' + base + ' which is not in GATE_IDS'
    if (suffix && !ctx.corpus.includes(base + suffix))
      return 'references stage ' + base + suffix + ' which appears nowhere in the repository'
    return null
  }
  if (primary.startsWith('plan.')) {
    const field = primary.slice('plan.'.length)
    return ctx.planFields.has(field) ? null : 'references unknown plan field "' + field + '"'
  }
  if (primary.startsWith('fingerprint.')) {
    const field = primary.slice('fingerprint.'.length)
    return ctx.fingerprintFields.has(field) ? null : 'references unknown fingerprint field "' + field + '"'
  }
  if (primary.startsWith('compiler/')) {
    const symbol = primary.slice('compiler/'.length)
    return new RegExp('\\b' + escapeRegExp(symbol) + '\\b').test(ctx.compilerCorpus)
      ? null
      : 'references compiler symbol "' + symbol + '" which does not exist under packages/compiler'
  }
  return ctx.corpus.includes(primary) ? null : 'is neither a rule id nor a symbol found in the repository'
}

export function checkConsumerTableIntegrity(
  root?: string,
  table: ReadonlyArray<ConsumerEntry> = MANIFEST_CONSUMERS
): ConsumerViolation[] {
  const out: ConsumerViolation[] = []
  const seen = new Set<string>()
  for (const e of table) {
    if (seen.has(e.field))
      out.push({ ruleId: 'G25/PUB-CONSUMER-TABLE', field: e.field, message: 'duplicate field entry' })
    seen.add(e.field)
    if (e.field.includes('*'))
      out.push({
        ruleId: 'G25/PUB-CONSUMER-TABLE',
        field: e.field,
        message: 'wildcard is forbidden (must list every field)'
      })
    if (e.consumers.length === 0)
      out.push({ ruleId: 'G25/PUB-CONSUMER-TABLE', field: e.field, message: 'no consumer listed' })
    for (const c of e.consumers) {
      if (!c.trim()) out.push({ ruleId: 'G25/PUB-CONSUMER-TABLE', field: e.field, message: 'empty consumer string' })
    }
  }
  // 反自证：给了 root 才做「字符串能否落到真实规则/符号」的核对（G25 运行期不带 root，结论不变）
  if (root) {
    const ctx = buildResolveContext(root)
    if ('error' in ctx) {
      out.push({ ruleId: 'G25/PUB-CONSUMER-TARGET', field: 'root', message: ctx.error })
      return out
    }
    for (const e of table) {
      for (const c of e.consumers) {
        if (!c.trim()) continue
        const why = unresolvableConsumer(c, ctx)
        if (why) out.push({ ruleId: 'G25/PUB-CONSUMER-TARGET', field: e.field, message: 'consumer "' + c + '" ' + why })
      }
    }
  }
  return out
}
