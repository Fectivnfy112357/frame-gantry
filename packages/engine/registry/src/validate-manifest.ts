import { MANIFEST_FIELDS, MANIFEST_OPTIONAL_FIELDS, GRANULARITIES } from '@framegantry/schema'
import type { ComponentManifest, InputSpec, Granularity } from '@framegantry/schema'

export interface ManifestViolation {
  ruleId: string
  field: string
  message: string
}

/**
 * G4① / G25①：18 字段齐全 + 枚举合法（纯函数，无 I/O）。
 */
export function checkManifestFields(m: Record<string, unknown>): ManifestViolation[] {
  const out: ManifestViolation[] = []
  const optional = new Set<string>(MANIFEST_OPTIONAL_FIELDS)
  for (const f of MANIFEST_FIELDS) {
    if (optional.has(f)) continue
    if (!(f in m)) out.push({ ruleId: 'G4/COMP-SCHEMA', field: f, message: 'missing required field ' + f })
  }
  const g = m.granularity
  if (typeof g === 'string' && !(GRANULARITIES as ReadonlyArray<string>).includes(g)) {
    out.push({ ruleId: 'G4/COMP-SCHEMA', field: 'granularity', message: 'not one of the 8 granularities: ' + g })
  }
  return out
}

/** 码点数，不是 String.length（槽位 的设计决定）。 */
export function codePointLength(s: string): number {
  return [...s].length
}

type InputViolation = {
  reason: 'TYPE' | 'ENUM' | 'REQUIRED' | 'RANGE' | 'MAXLEN' | 'MAXITEMS'
  message: string
  hint: string
}

// 消费方索引从实际发出的 ruleId 字面量校验清单字段，保留完整标识。
const inputRules = {
  TYPE: { ruleId: 'G2/SLOT-TYPE' },
  ENUM: { ruleId: 'G2/SLOT-ENUM' },
  REQUIRED: { ruleId: 'G2/SLOT-REQUIRED' },
  RANGE: { ruleId: 'G2/SLOT-RANGE' },
  MAXLEN: { ruleId: 'G2/SLOT-MAXLEN' },
  MAXITEMS: { ruleId: 'G2/SLOT-MAXITEMS' }
} satisfies { [K in InputViolation['reason']]: { ruleId: `G2/SLOT-${K}` } }

/** 装配与预检共用输入判据。只有未提供的可选值可以省略。 */
export function inputViolation(spec: InputSpec, v: unknown): InputViolation | null {
  if (v === undefined)
    return spec.required
      ? { reason: 'REQUIRED', message: '为必填槽位', hint: '补上 ' + spec.name + '（' + spec.type + '）' }
      : null
  switch (spec.type) {
    case 'number':
      if (typeof v !== 'number' || !Number.isFinite(v))
        return { reason: 'TYPE', message: '必须是有限数字', hint: '改成有限数字' }
      if (spec.range && (v < spec.range[0] || v > spec.range[1]))
        return { reason: 'RANGE', message: v + ' 不在 [' + spec.range.join(', ') + ']', hint: '改成范围内的值' }
      break
    case 'series':
      if (!Array.isArray(v)) return { reason: 'TYPE', message: '必须是数组', hint: '改成数组' }
      if (spec.maxItems !== undefined && v.length > spec.maxItems)
        return { reason: 'MAXITEMS', message: v.length + ' 项超过上限 ' + spec.maxItems, hint: '删减条目' }
      break
    case 'enum':
      if (typeof v !== 'string' || !spec.enum?.includes(v))
        return { reason: 'ENUM', message: '不在枚举 ' + spec.enum?.join(' / '), hint: '改成枚举内的值' }
      break
    default:
      if (typeof v !== 'string') return { reason: 'TYPE', message: spec.type + ' 必须是字符串', hint: '改成字符串' }
      if (spec.type === 'text' && spec.maxLength !== undefined && codePointLength(v) > spec.maxLength)
        return { reason: 'MAXLEN', message: '超过 ' + spec.maxLength + ' 个码点', hint: '截短文本' }
  }
  return null
}

export function checkInputs(
  inputs: InputSpec[],
  slots: Record<string, unknown> | undefined,
  _instancePath: string
): ManifestViolation[] {
  const out: ManifestViolation[] = []
  for (const spec of inputs) {
    const issue = inputViolation(spec, slots?.[spec.name])
    if (issue) out.push({ ...inputRules[issue.reason], field: 'inputs[' + spec.name + ']', message: issue.message })
  }
  return out
}

/** G4③：父的 children.allowedGranularity 必须含子的 granularity；atom 只能当叶子。 */
export function checkNesting(parent: ComponentManifest, childGranularity: Granularity): ManifestViolation[] {
  const out: ManifestViolation[] = []
  const allowed = parent.children?.allowedGranularity ?? []
  if (!allowed.includes(childGranularity)) {
    out.push({
      ruleId: 'G4/COMP-NESTING',
      field: 'children.allowedGranularity',
      message: parent.id + ' does not allow ' + childGranularity
    })
  }
  return out
}

/** G20⑤ / G25③：acceptance 的采样区必须有 expect；notJudged 必须有 reason。 */
export function checkAcceptance(m: ComponentManifest): ManifestViolation[] {
  const out: ManifestViolation[] = []
  for (const [i, r] of (m.acceptance.colorDeviation?.sampleRegions ?? []).entries()) {
    if (!r.expect)
      out.push({
        ruleId: 'G20/COL-NOTJUDGED-MISSING',
        field: 'sampleRegions[' + i + ']',
        message: 'region has no expect'
      })
    else if (r.expect.kind === 'notJudged' && !r.expect.reason) {
      out.push({
        ruleId: 'G20/COL-NOTJUDGED-REASON',
        field: 'sampleRegions[' + i + '].expect',
        message: 'notJudged requires reason'
      })
    }
  }
  return out
}
