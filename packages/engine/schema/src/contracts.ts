import { z } from 'zod'
import { planSchema } from './plan.ts'
import { manifestSchema } from './manifest.ts'
import { projectSchema } from './project.ts'
import { MANIFEST_VERSION, PLAN_VERSION, SCHEMA_VERSION } from './version.ts'
import { FINGERPRINT_VERSION } from './fingerprint.ts'

/**
 * §4.3 G30①：契约「只允许增不允语义变更」的机械内核。
 *
 * 冻结快照（packages/engine/schema/contracts/<contract>.json）记录**当前主版本线**的字段集合、
 * 枚举取值与字段类型；live 侧每次运行从 zod schema 现推。比较方向固定为
 * 「快照 → live」：live 少了字段、枚举取值变少、类型变了 = 破坏性变更 → 必须升主版本
 * （并换一份新主版本线的快照，旧快照随迁移说明一起留档）。新增字段/新增枚举取值不阻断。
 */
export type ContractName = 'plan' | 'manifest' | 'project' | 'fingerprint'

export interface ContractShape {
  fields: string[]
  enums: Record<string, string[]>
  types: Record<string, string>
}

export interface ContractSnapshot extends ContractShape {
  contract: ContractName
  version: string
}

export interface ContractDiff {
  removedFields: string[]
  addedFields: string[]
  removedEnumValues: Array<{ field: string; values: string[] }>
  changedTypes: Array<{ field: string; from: string; to: string }>
}

/** 每个契约当前的版本号（快照里的 version 必须与之相等：升版本时换快照，否则 GR-G30-01 失败）。 */
export const CONTRACT_VERSIONS: Record<ContractName, string> = {
  plan: PLAN_VERSION,
  manifest: MANIFEST_VERSION,
  project: SCHEMA_VERSION,
  // fingerprint 没有 zod 形态（它是产物的字段集合，不是入参），版本号来自 fingerprint.ts
  fingerprint: FINGERPRINT_VERSION
}

/** 有 zod 形态、能对 live 现推字段集合的契约（fingerprint 不在其中，见上）。 */
const SCHEMAS: Record<Exclude<ContractName, 'fingerprint'>, z.ZodTypeAny> = {
  plan: planSchema,
  manifest: manifestSchema,
  project: projectSchema
}

/** zod 类型名归一；只到「粗类型」粒度——G30 判的是语义变更，不是泛型签名。 */
function zodTypeOf(schema: unknown): string {
  const def = (schema as { _def?: Record<string, unknown> } | null)?._def
  const name = (def?.typeName as string | undefined) ?? 'unknown'
  const d = def as Record<string, unknown> | undefined
  switch (name) {
    case 'ZodString':
      return 'string'
    case 'ZodNumber':
      return 'number'
    case 'ZodBoolean':
      return 'boolean'
    case 'ZodEnum':
      return 'enum'
    case 'ZodLiteral':
      return 'literal'
    case 'ZodAny':
      return 'any'
    case 'ZodUnknown':
      return 'unknown'
    case 'ZodArray':
      return 'array<' + zodTypeOf(d?.type) + '>'
    case 'ZodNullable':
      return zodTypeOf(d?.innerType) + '|null'
    case 'ZodOptional':
      return zodTypeOf(d?.innerType) + '|undefined'
    case 'ZodRecord':
      return 'record'
    case 'ZodUnion':
      return 'union(' + (((d?.options as unknown[]) ?? []).map((o) => zodTypeOf(o)).join('|') || '?') + ')'
    case 'ZodObject':
      return 'object'
    case 'ZodEffects':
      return zodTypeOf(d?.schema)
    default:
      return String(name).replace(/^Zod/, '').toLowerCase()
  }
}

/** 枚举取值：递归收集 zod 树里的 ZodEnum，路径用 a.b / a[].b 表示。 */
function collectEnums(schema: unknown, prefix: string, out: Record<string, string[]>, depth = 0): void {
  // 6 层：manifest → slots(可选) → [] → 对象 → 字段 → 枚举。4 层会在
  // 「对象数组的字段枚举」上截断，让快照记了 slots[].accepts[]、live 侧却读不到。
  if (depth > 6) return
  const def = (schema as { _def?: Record<string, unknown> } | null)?._def
  if (!def) return
  const typeName = def.typeName
  if (typeName === 'ZodEnum') {
    const options = (def.values as string[] | undefined) ?? []
    if (prefix) out[prefix] = [...options].sort()
    return
  }
  if (typeName === 'ZodArray') {
    collectEnums(def.type, prefix.endsWith('[]') ? prefix : prefix + '[]', out, depth + 1)
    return
  }
  if (typeName === 'ZodNullable' || typeName === 'ZodOptional' || typeName === 'ZodEffects') {
    collectEnums(def.innerType ?? def.schema, prefix, out, depth + 1)
    return
  }
  if (typeName === 'ZodObject') {
    const shape = (def.shape as (() => Record<string, unknown>) | undefined)?.()
    if (!shape) return
    for (const key of Object.keys(shape)) {
      collectEnums(shape[key], prefix ? prefix + '.' + key : key, out, depth + 1)
    }
  }
}

/** live 侧：从 zod schema 现推字段集合 / 枚举取值 / 顶层字段类型。 */
export function liveContract(name: ContractName): ContractShape {
  if (name === 'fingerprint') {
    // fingerprint 的字段集合由 FINGERPRINT_FIELDS 声明（不在 zod 里）：拿同一份常量当 live 侧，
    // 避免「快照 vs 另一份手抄表」的漂移。
    throw new Error(
      'E_CONTRACT_NO_SCHEMA: fingerprint has no zod form; compare contracts/fingerprint.json against FINGERPRINT_FIELDS'
    )
  }
  const schema = SCHEMAS[name] as unknown as { shape: Record<string, unknown> }
  const fields = Object.keys(schema.shape).sort()
  const types: Record<string, string> = {}
  for (const f of fields) types[f] = zodTypeOf(schema.shape[f])
  const enums: Record<string, string[]> = {}
  collectEnums(schema, '', enums)
  return { fields, enums, types }
}

/** 比较方向固定：snapshot 是已发布基线，live 是当前实现。 */
export function diffContract(snapshot: ContractShape, live: ContractShape): ContractDiff {
  const snapFields = new Set(snapshot.fields)
  const liveFields = new Set(live.fields)
  const removedFields = snapshot.fields.filter((f) => !liveFields.has(f)).sort()
  const addedFields = live.fields.filter((f) => !snapFields.has(f)).sort()

  const removedEnumValues: ContractDiff['removedEnumValues'] = []
  for (const field of Object.keys(snapshot.enums).sort()) {
    const before = snapshot.enums[field] ?? []
    const after = live.enums[field] ?? []
    const gone = before.filter((v) => !after.includes(v))
    if (gone.length > 0) removedEnumValues.push({ field, values: gone.sort() })
  }

  const changedTypes: ContractDiff['changedTypes'] = []
  for (const field of Object.keys(snapshot.types).sort()) {
    if (!liveFields.has(field)) continue // 删字段已由 removedFields 表达，不重复计
    const from = snapshot.types[field] as string
    const to = live.types[field] as string
    if (from !== to) changedTypes.push({ field, from, to })
  }

  return { removedFields, addedFields, removedEnumValues, changedTypes }
}

/** 只增 = 没有删字段、没有丢枚举取值、没有改类型。 */
export function isAdditiveOnly(diff: ContractDiff): boolean {
  return diff.removedFields.length === 0 && diff.removedEnumValues.length === 0 && diff.changedTypes.length === 0
}
