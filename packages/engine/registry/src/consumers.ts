import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { FINGERPRINT_FIELDS, planSchema } from '@framegantry/schema'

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
  { field: 'failureHints', consumers: ['G23/ATTR-REMEDIATION'] },
  // manifest 1.2.0 新增两个字段：消费方分别在 P2（编译期缩放注入）与 P4（槽绑定校验 + 指纹）
  // 落地，现阶段如实登记为 missing（见下方 UNRESOLVED_GATE_CRITERIA），不写幻影消费方。
  // 与 children 的分工是硬边界：槽是命名引用，不建实例、不成树（设计稿 §5.8）。
  { field: 'layout', consumers: ['G4/COMP-LAYOUT'] },
  { field: 'layout.designWidth', consumers: ['G4/COMP-LAYOUT'] },
  { field: 'layout.designHeight', consumers: ['G4/COMP-LAYOUT'] },
  { field: 'layout.origin', consumers: ['G4/COMP-LAYOUT'] },
  { field: 'slots[]', consumers: ['G4/COMP-SLOTS'] },
  { field: 'slots[].name', consumers: ['G4/COMP-SLOTS'] },
  { field: 'slots[].accepts[]', consumers: ['G4/COMP-SLOTS'] },
  { field: 'slots[].required', consumers: ['G4/COMP-SLOTS'] }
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
 *   - `G<编号>/<子判据>`  → 编号必须在 packages/engine/gates/src/registry.ts 的 GATE_IDS 里；
 *                            子判据必须是**实际发出的 ruleId**（精确相等或同族前缀），
 *                            或在 UNRESOLVED_GATE_CRITERIA 里逐条登记并写明理由；
 *   - `plan.<字段>`         → 必须在 planSchema 的顶层字段里；
 *   - `fingerprint.<字段>`  → 必须在 FINGERPRINT_FIELDS 里；
 *   - `compiler/<符号>`    → 必须在 packages/engine/compiler 的源码里出现（词边界）；
 *   - 其它形态              → 必须在仓库语料里逐字出现（规则 id 或标识符）。
 * 语料排除本文件自身：表的文字不能证明表里的东西存在。
 *
 * 子判据这一层为什么需要登记表：仓内没有第二份机器可读的判据编号清单
 * （doc/gates.md 的判据文字不是编号表），现有 85 条 G 前缀消费方里有 39 条
 * 找不到同名 ruleId——其中一部分是别名的（G5/ASSET-DIGEST ↔ G5/ASSET-HASH），
 * 一部分是**未实现的**（G4/COMP-CHILDREN-COUNT、G4/TIMING、G23/ATTR-REMEDIATION）。
 * 硬收紧会把这些真实条目一并误红，所以按「能校验的先校验、不能校验的如实登记」处理：
 * 登记表把每条的真相写清楚，并由 consumer-targets 测试钉住集合；新增字符串必须先登记。
 */
const GATE_REF = /^G\d+[a-z]?\//
// 语料不含 tests：测试里的字符串（尤其是本校验自己的反例）不能证明消费方在产物里真实存在
const CORPUS_DIRS = ['packages/engine', 'packages/sdk', 'components', 'src/tooling']
const CORPUS_SKIP = new Set(['packages/engine/registry/src/consumers.ts'])

interface ResolveContext {
  gateIds: Set<string>
  /** 门禁/注册表/校验器/运行时实际发出的 ruleId（不含测试：测试里的字符串不能证明规则存在） */
  ruleIds: Set<string>
  planFields: Set<string>
  fingerprintFields: Set<string>
  corpus: string
  compilerCorpus: string
}

/**
 * 「子判据名找不到同名 ruleId」的登记表（如实登记，不是放行）。
 *
 * 每条都要写清它是哪一种情况：
 *  - alias：该方面由另一个 ruleId 发出（例：G5/ASSET-DIGEST → G5/ASSET-HASH）；
 *  - aspect：门禁读取该字段，但裁决以同一门的另一条 ruleId 发出；
 *  - missing：字段被登记成有消费方，但实现里**没有对应判据**（缺口，不得当成已消费）。
 * missing 的条目是这篇表自己的欠账清单，改动实现把缺口补上后要把条目删掉
 * （测试会判「已能解析却仍登记」为过期登记）。
 */
export type CriterionGapKind = 'alias' | 'aspect' | 'missing'
export interface CriterionGapEntry {
  gate: string
  criterion: string
  kind: CriterionGapKind
  why: string
}

export const UNRESOLVED_GATE_CRITERIA: ReadonlyArray<CriterionGapEntry> = [
  {
    gate: 'G4',
    criterion: 'COMP-LAYOUT',
    kind: 'missing',
    why: 'layout 的消费方是编译期缩放注入（compositionWidth/designWidth → transform:scale），实现落在 P2 的 host-template 与参数透传；schema 先收字段，门禁尚无读取点——落地后删本条'
  },
  {
    gate: 'G4',
    criterion: 'COMP-SLOTS',
    kind: 'missing',
    why: 'slots 的消费方是 E_SLOT_UNRESOLVED / E_SLOT_UNBOUND 校验与指纹（P4）；落地后删本条'
  },
  {
    gate: 'G1',
    criterion: 'SCHEMA-VERSION',
    kind: 'aspect',
    why: 'G1 emits SCHEMA-FIELD/DIM/FPS/DURATION; manifest/plan version compatibility is judged by G30/PUB-VERSION-BREAK'
  },
  {
    gate: 'G4',
    criterion: 'COMP-IDENTITY',
    kind: 'aspect',
    why: 'identity resolution is emitted as G4/COMP-ID-UNRESOLVED; there is no separate COMP-IDENTITY verdict'
  },
  {
    gate: 'G11b',
    criterion: 'BACKEND-SELECT',
    kind: 'aspect',
    why: 'G11b verdicts are emitted under G11/ENV-* (mode/backend/flags); no BACKEND-SELECT rule id'
  },
  {
    gate: 'G11b',
    criterion: 'WEBGL',
    kind: 'aspect',
    why: 'WebGL availability is judged by the probe and emitted as G11/ENV-WEBGL-FAIL, not under the G11b segment id'
  },
  {
    gate: 'G11b',
    criterion: 'THREE',
    kind: 'aspect',
    why: 'three capability is read through plan.envRequirement; the backend verdict is emitted as G11/ENV-*'
  },
  {
    gate: 'G11b',
    criterion: 'PIXI',
    kind: 'aspect',
    why: 'pixi capability is read through plan.envRequirement; the backend verdict is emitted as G11/ENV-*'
  },
  {
    gate: 'G4',
    criterion: 'COMP-CHILDREN-COUNT',
    kind: 'missing',
    why: 'G4 does not implement children.min/max; checkNesting only judges allowedGranularity — the consumer string is a claim, not an implementation'
  },
  {
    gate: 'G3',
    criterion: 'THEME-CONSUMES',
    kind: 'aspect',
    why: 'consumes membership is judged and emitted as G3/THEME-UNRESOLVED'
  },
  {
    gate: 'G3',
    criterion: 'THEME-OPTIONAL',
    kind: 'missing',
    why: 'optional tokens only feed the UNRESOLVED exemption in g03-theme.ts; no dedicated verdict'
  },
  { gate: 'G5', criterion: 'ASSET-PATH', kind: 'aspect', why: 'path existence is emitted as G5/ASSET-MISSING' },
  { gate: 'G5', criterion: 'ASSET-DIGEST', kind: 'alias', why: 'sha256 mismatch is emitted as G5/ASSET-HASH' },
  {
    gate: 'G5',
    criterion: 'ASSET-REQUIRED',
    kind: 'missing',
    why: 'G5 never reads assets[].required; required is consumed by G9/REF-DECLARED-UNUSED (see design 10.4 ownership rule)'
  },
  {
    gate: 'G4',
    criterion: 'TIMING',
    kind: 'missing',
    why: 'G4 does not read manifest.timing; duration and cut points are judged by G14/G19'
  },
  { gate: 'G4', criterion: 'TIMING-EASE', kind: 'missing', why: 'timing.ease has no gate implementation' },
  {
    gate: 'G14',
    criterion: 'FRM-DETERMINISM',
    kind: 'missing',
    why: 'randomness.usesSeed is not read by G14 today; seed enters the fingerprint via fingerprint.seed, and randomness.notes is a record item only'
  },
  {
    gate: 'G20',
    criterion: 'COL-REGION',
    kind: 'aspect',
    why: 'G20 reads sampleRegions and emits COL-NOTJUDGED-MISSING / COL-EFFECT-BOUNDS / COL-SOLID; COL-REGION is an aspect label'
  },
  {
    gate: 'G20',
    criterion: 'COL-FRAMES',
    kind: 'aspect',
    why: 'sampled frames feed the scan; the empty-set case is emitted as G20/COL-NO-EVIDENCE'
  },
  {
    gate: 'G20',
    criterion: 'COL-RECT',
    kind: 'aspect',
    why: 'rect bounds are judged inside G20/COL-EFFECT-BOUNDS (effect) and the solid scan; no COL-RECT id'
  },
  {
    gate: 'G20',
    criterion: 'COL-SPACE',
    kind: 'aspect',
    why: 'space is fixed to srgb in the solid scan; no separate verdict'
  },
  {
    gate: 'G20',
    criterion: 'COL-METRIC',
    kind: 'aspect',
    why: 'metric is fixed to maxChannelDelta in the solid scan; no separate verdict'
  },
  {
    gate: 'G20',
    criterion: 'COL-THRESHOLD',
    kind: 'aspect',
    why: 'maxDelta is read by the solid scan via thresholds-policy; unmet thresholds surface as COL-KIND-UNSUPPORTED / needs-threshold'
  },
  {
    gate: 'G20',
    criterion: 'COL-RAMP',
    kind: 'missing',
    why: 'ramp is declared but not implemented; it surfaces as G20/COL-KIND-UNSUPPORTED (needs-threshold)'
  },
  {
    gate: 'G20',
    criterion: 'COL-PALETTE',
    kind: 'missing',
    why: 'palette is declared but not implemented; it surfaces as G20/COL-KIND-UNSUPPORTED (needs-threshold)'
  },
  {
    gate: 'G14',
    criterion: 'FRM-DRAW',
    kind: 'alias',
    why: 'per-frame render counts are emitted as G14/DET-007-PER-FRAME-RENDER'
  },
  {
    gate: 'G23',
    criterion: 'ATTR-REMEDIATION',
    kind: 'missing',
    why: 'failureHints is not read by G23; remediation text is produced by each gate directly'
  }
]

const GATE_RULE_PREFIX = /^G\d+[a-z]?\//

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

/** 发 ruleId 的四个包：门禁、注册表（结构校验的 ruleId 由 G4/G25 转述）、校验器、运行时。 */
const RULE_ID_DIRS = [
  'packages/engine/gates/src',
  'packages/engine/registry/src',
  'packages/engine/validator/src',
  'packages/engine/runtime/src'
]

function buildResolveContext(root: string): ResolveContext | { error: string } {
  const registryPath = join(root, 'packages/engine/gates/src/registry.ts')
  if (!existsSync(registryPath)) return { error: 'gate registry unreadable at ' + registryPath }
  const gateIds = new Set(
    [...readFileSync(registryPath, 'utf8').matchAll(/'(G\d+[a-z]?)'/g)].map((m) => m[1] as string)
  )
  const files: string[] = []
  for (const dir of CORPUS_DIRS) if (existsSync(join(root, dir))) collectTree(root, dir, files)
  const corpus = files.map((f) => readFileSync(join(root, f), 'utf8')).join('\n')
  const compilerFiles: string[] = []
  if (existsSync(join(root, 'packages/engine/compiler/src')))
    collectTree(root, 'packages/engine/compiler/src', compilerFiles)
  const compilerCorpus = compilerFiles.map((f) => readFileSync(join(root, f), 'utf8')).join('\n')
  const ruleIds = new Set<string>()
  for (const dir of RULE_ID_DIRS) {
    if (!existsSync(join(root, dir))) continue
    const ids: string[] = []
    collectTree(root, dir, ids)
    for (const f of ids) {
      for (const m of readFileSync(join(root, f), 'utf8').matchAll(/ruleId:\s*'([^']+)'/g)) {
        const id = m[1] as string
        if (GATE_RULE_PREFIX.test(id)) ruleIds.add(id)
      }
    }
  }
  return {
    gateIds,
    ruleIds,
    planFields: new Set(Object.keys(planSchema.shape)),
    fingerprintFields: new Set(FINGERPRINT_FIELDS as ReadonlyArray<string>),
    corpus,
    compilerCorpus
  }
}

/**
 * 子判据是否落到实际发出的 ruleId：精确相等，或同族前缀（G18/DFR 覆盖 G18/DFR-*）。
 * 都不中时再看登记表；登记表里没有 → 拒绝（这之前是「任意字符串都接受」）。
 */
export function criterionGapOf(
  primary: string,
  ruleIds: ReadonlySet<string>,
  gaps: ReadonlyArray<CriterionGapEntry> = UNRESOLVED_GATE_CRITERIA
): CriterionGapEntry | null {
  const resolved = [...ruleIds].some((id) => id === primary || id.startsWith(primary + '-'))
  const reg = gaps.find((g) => g.gate + '/' + g.criterion === primary)
  if (!resolved && reg) return reg
  return null
}

/** 解析不到就返回原因；解析得到返回 null。 */
export function unresolvableConsumer(
  consumer: string,
  ctx: ResolveContext,
  gaps: ReadonlyArray<CriterionGapEntry> = UNRESOLVED_GATE_CRITERIA
): string | null {
  const primary = consumer.split('(')[0]!.trim()
  if (GATE_REF.test(primary)) {
    // G11 拆段后写作 G11a/G11b/G11c：基号必须在 GATE_IDS 里，段后缀必须真的在仓库里出现过
    const ref = /^(G\d+)([a-z]?)\//.exec(primary) as RegExpExecArray
    const base = ref[1] as string
    const suffix = ref[2] ?? ''
    if (!ctx.gateIds.has(base)) return 'references gate ' + base + ' which is not in GATE_IDS'
    if (suffix && !ctx.corpus.includes(base + suffix))
      return 'references stage ' + base + suffix + ' which appears nowhere in the repository'
    // 子判据：必须落到实际发出的 ruleId，或在登记表里如实登记（不再接受任意字符串）
    if (criterionGapOf(primary, ctx.ruleIds, gaps)) return null
    const resolved = [...ctx.ruleIds].some((id) => id === primary || id.startsWith(primary + '-'))
    if (resolved) return null
    return (
      'declares sub-criterion "' +
      primary.split('/')[1] +
      '" which matches no emitted rule id under ' +
      primary.split('/')[0] +
      ' and is not listed in UNRESOLVED_GATE_CRITERIA'
    )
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
      : 'references compiler symbol "' + symbol + '" which does not exist under packages/engine/compiler'
  }
  return ctx.corpus.includes(primary) ? null : 'is neither a rule id nor a symbol found in the repository'
}

export interface ConsumerIntegrityOptions {
  /** 子判据登记表（默认 UNRESOLVED_GATE_CRITERIA）；测试可注入以验证「过期登记」被判出 */
  gaps?: ReadonlyArray<CriterionGapEntry>
}

/**
 * 常量表自检。
 *
 * 运行期只有测试调用它：G25 的门禁实现只调 checkFieldConsumers（字段是否有消费方），
 * 不调本函数，也拿不到 root。所以这里的「反自证」核对是**测试期**保证，
 * 不是每次 G25 都会重跑的部分——把它写成「G25 运行期也在调」是不准确的。
 */
export function checkConsumerTableIntegrity(
  root?: string,
  table: ReadonlyArray<ConsumerEntry> = MANIFEST_CONSUMERS,
  opts: ConsumerIntegrityOptions = {}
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
  // 反自证：给了 root 才做「字符串能否落到真实规则/符号」的核对。
  // 不带 root 时只做结构检查（没有语料就无法证明字符串存在，也不能假装已经核对过）。
  if (root) {
    const ctx = buildResolveContext(root)
    if ('error' in ctx) {
      out.push({ ruleId: 'G25/PUB-CONSUMER-TARGET', field: 'root', message: ctx.error })
      return out
    }
    const gaps = opts.gaps ?? UNRESOLVED_GATE_CRITERIA
    for (const e of table) {
      for (const c of e.consumers) {
        if (!c.trim()) continue
        const why = unresolvableConsumer(c, ctx, gaps)
        if (why) out.push({ ruleId: 'G25/PUB-CONSUMER-TARGET', field: e.field, message: 'consumer "' + c + '" ' + why })
      }
    }
    // 登记表自检只对真实表有意义（调用方传自定义表时，登记表与它无关）：
    // 每条登记都必须仍被表引用、且仍解析不到；否则是过期登记（缺口已补或已改名）。
    for (const g of table === MANIFEST_CONSUMERS || opts.gaps !== undefined ? gaps : []) {
      const key = g.gate + '/' + g.criterion
      if (!g.why || g.why.trim().length <= 10)
        out.push({ ruleId: 'G25/PUB-CONSUMER-TARGET', field: key, message: 'registered gap has no usable reason' })
      const referenced = table.some((e) => e.consumers.some((c) => c.split('(')[0]!.trim() === key))
      if (!referenced)
        out.push({
          ruleId: 'G25/PUB-CONSUMER-TARGET',
          field: key,
          message: 'registered as an unresolved criterion but no consumer references it'
        })
      if ([...ctx.ruleIds].some((id) => id === key || id.startsWith(key + '-')))
        out.push({
          ruleId: 'G25/PUB-CONSUMER-TARGET',
          field: key,
          message: 'is registered as unresolved but now resolves to an emitted rule id — drop the registration'
        })
    }
  }
  return out
}
