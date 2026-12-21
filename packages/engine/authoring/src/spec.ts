/**
 * 参数面（JSON Schema 子集）与成员规格的构造器。
 *
 * 为什么参数面写在代码里而不是一份单独的 JSON：31 个成员的名字、默认值、错误码与 schema
 * 一旦分居两处就会漂移。这里让「函数实现 + 规格」同文件，`catalog.json` 由脚本从本模块生成
 * （生成物不许手改，判据是 `UT-AUTHORING-000` 的源码 ↔ 生成物一致）。
 *
 * 只覆盖 describe 需要的子集：type / properties / required / items / enum / minimum / maximum / multipleOf / additionalProperties。
 */
import { fail } from './errors.ts'

/** JSON Schema 的受支持子集（describe 读它，validateParams 执行它）。 */
export type ParameterBranchGroup =
  | { id: string; relation: 'exactly-one'; members: string[] }
  | {
      id: string
      relation: 'requires'
      when: { member: string; equals?: unknown; present?: boolean; anyOf?: string[] }
      members: string[]
    }
  | {
      id: string
      relation: 'conditional-default'
      when: { member: string; equals?: unknown; present?: boolean; anyOf?: string[] }
      defaults: Record<string, unknown>
    }
  | { id: string; relation: 'derived-default'; members: string[]; from: string }

export interface JsonSchema {
  type?: 'object' | 'array' | 'number' | 'string' | 'boolean'
  properties?: Record<string, JsonSchema>
  required?: string[]
  items?: JsonSchema
  enum?: readonly (string | number)[]
  minimum?: number
  maximum?: number
  multipleOf?: number
  minItems?: number
  maxItems?: number
  description?: string
  default?: unknown
  additionalProperties?: boolean
  /** true 时允许 null；约定是「null = 用预设/由解算器决定」，不是缺省值缺失 */
  nullable?: boolean
  /** 显式描述互斥、条件必填与真实的条件/派生默认语义。 */
  branchGroups?: ParameterBranchGroup[]
}

/** 一个成员（求解函数）的完整规格：参数面、默认值、具名错误、求解分级。 */
export interface MemberSpec {
  /** 点号名，形如 form.path；命名空间封闭在 catalog.ts 的 MEMBER_NAMES。 */
  name: string
  dir: 'geometry' | 'shading' | 'linkage' | 'typography' | 'motion'
  summary: string
  /** L0 静态预计算 / L1 逐帧纯查询 / L2 有界烘焙。 */
  level: 'L0' | 'L1' | 'L2'
  params: JsonSchema
  defaults: Record<string, unknown>
  errors: readonly string[]
  since: string
}

export function obj(
  properties: Record<string, JsonSchema>,
  required: readonly string[] = [],
  extra: Partial<JsonSchema> = {}
): JsonSchema {
  return { type: 'object', properties, required: [...required], additionalProperties: false, ...extra }
}

export function num(extra: Partial<JsonSchema> = {}): JsonSchema {
  return { type: 'number', ...extra }
}

export function int(extra: Partial<JsonSchema> = {}): JsonSchema {
  return { type: 'number', ...extra }
}

export function str(values?: readonly string[], extra: Partial<JsonSchema> = {}): JsonSchema {
  return values ? { type: 'string', enum: [...values], ...extra } : { type: 'string', ...extra }
}

export function bool(extra: Partial<JsonSchema> = {}): JsonSchema {
  return { type: 'boolean', ...extra }
}

export function arr(items: JsonSchema, extra: Partial<JsonSchema> = {}): JsonSchema {
  return { type: 'array', items, ...extra }
}

export function point(): JsonSchema {
  return obj({ x: num(), y: num() }, ['x', 'y'])
}

export function poly(min = 3): JsonSchema {
  return arr(point(), { minItems: min, description: '闭合多边形，首尾不重复' })
}

export function spec(input: MemberSpec): MemberSpec {
  return input
}

/** 用 schema 校验一份输入，返回全部问题（空数组 = 通过）。给测试与 `describe` 的调用方共用。 */
export function validateParams(schema: JsonSchema, input: unknown, path = '/'): string[] {
  const out: string[] = []
  walk(schema, input, path, out)
  return out
}

function walk(schema: JsonSchema, value: unknown, path: string, out: string[]): void {
  if (value === null) {
    if (!schema.nullable) out.push(path + ': null is not allowed')
    return
  }
  if (schema.type === 'object') {
    if (typeof value !== 'object' || value === null || Array.isArray(value)) {
      out.push(path + ': expected object')
      return
    }
    const rec = value as Record<string, unknown>
    for (const key of schema.required ?? []) {
      if (!(key in rec)) out.push(path + '/' + key + ': required')
    }
    for (const group of schema.branchGroups ?? []) {
      if (group.relation === 'exactly-one') {
        const count = group.members.filter((key) => key in rec).length
        if (count !== 1)
          out.push(path + ': branch group ' + group.id + ' requires exactly one of ' + group.members.join(', '))
      } else if (group.relation === 'requires') {
        const matches = group.when.anyOf
          ? group.when.anyOf.some((member) => member in rec)
          : group.when.equals !== undefined
            ? rec[group.when.member] === group.when.equals
            : group.when.present === false
              ? !(group.when.member in rec)
              : group.when.member in rec
        if (matches)
          for (const key of group.members)
            if (!(key in rec)) out.push(path + '/' + key + ': required by branch group ' + group.id)
      }
    }
    for (const [key, sub] of Object.entries(schema.properties ?? {})) {
      if (key in rec) walk(sub, rec[key], path === '/' ? '/' + key : path + '/' + key, out)
    }
    if (schema.additionalProperties === false) {
      for (const key of Object.keys(rec)) {
        if (!(key in (schema.properties ?? {}))) out.push(path + '/' + key + ': unknown property')
      }
    }
    return
  }
  if (schema.type === 'array') {
    if (!Array.isArray(value)) {
      out.push(path + ': expected array')
      return
    }
    const min = schema.minItems ?? 0
    if (value.length < min) out.push(path + ': expected at least ' + min + ' items')
    if (schema.maxItems !== undefined && value.length > schema.maxItems)
      out.push(path + ': expected at most ' + schema.maxItems + ' items')
    if (schema.items) value.forEach((v, i) => walk(schema.items as JsonSchema, v, path + '/' + i, out))
    return
  }
  if (schema.type === 'number') {
    if (typeof value !== 'number' || !Number.isFinite(value)) {
      out.push(path + ': expected number')
      return
    }
    if (schema.multipleOf !== undefined && !Number.isInteger(value / schema.multipleOf))
      out.push(path + ': expected a multiple of ' + schema.multipleOf)
    if (schema.minimum !== undefined && value < schema.minimum) out.push(path + ': below minimum ' + schema.minimum)
    if (schema.maximum !== undefined && value > schema.maximum) out.push(path + ': above maximum ' + schema.maximum)
  }
  if (schema.type === 'string' && typeof value !== 'string') out.push(path + ': expected string')
  if (schema.type === 'boolean' && typeof value !== 'boolean') out.push(path + ': expected boolean')
  if (schema.enum && !schema.enum.includes(value as string | number)) {
    out.push(path + ': expected one of ' + JSON.stringify(schema.enum))
  }
}

/** 规格自检：默认值必须能通过自己的参数面。求解函数入口不调用它（入口自己做具名守卫）。 */
export function assertSpec(member: MemberSpec): void {
  const problems = validateParams(member.params, member.defaults)
  if (problems.length > 0) {
    fail('E_AUTHORING_SPEC', '/' + member.name, problems.join('; '))
  }
}
