import { stableStringify } from '@framegantry/schema'
import type { GateVerdict } from '@framegantry/schema'

export const RULE_CATEGORIES = [
  'SCHEMA',
  'SLOT',
  'THEME',
  'COMP',
  'ASSET',
  'HOST',
  'LINT',
  'READY',
  'REF',
  'SCALE',
  'ENV',
  'EXIT',
  'FRM',
  'STALL',
  'INT',
  'BLK',
  'CUT',
  'COL',
  'AUD',
  'REP',
  'ATTR',
  'REQ',
  'PUB',
  'DELIVER',
  'GATE'
] as const

export function ruleId(gateId: string, category: string, detail: string): string {
  return gateId + '/' + category + '-' + detail
}

const BANNED_REMEDIATION = ['please check', 'fix the issue', '检查一下']

/** §2.1：block 必须有 remediation，且不得是无对象短语。 */
export function assertRemediation(v: GateVerdict): void {
  if (v.status !== 'block') return
  const r = (v.remediation ?? '').trim().toLowerCase()
  if (!r) throw new Error('InternalError: block verdict without remediation (' + v.ruleId + ')')
  for (const b of BANNED_REMEDIATION) {
    if (r === b || r.startsWith(b)) throw new Error('InternalError: remediation is not actionable: ' + v.remediation)
  }
}

/**
 * §2.2 模板：current 超 64 字符截断为「前 61 字符…(len=N)」，对象型值先 stableStringify。
 * 禁止出现 [object Object]。
 */
export function formatValue(v: string | undefined): string {
  if (v === undefined) return '<missing>'
  const s = v.trim()
  if (s === '[object Object]')
    throw new Error('InternalError: current/limit must be stableStringify-ed, got [object Object]')
  if (s.length <= 64) return s
  return s.slice(0, 61) + '…(len=' + s.length + ')'
}

export function formatGateError(v: GateVerdict): string {
  assertRemediation(v)
  const parts = ['[' + v.ruleId + ']', 'object=' + v.objectKind + ':' + v.objectId]
  if (v.field) parts.push('field=' + v.field)
  parts.push('current=' + formatValue(v.current))
  parts.push('limit=' + formatValue(v.limit))
  if (v.remediation) parts.push('remediation=' + v.remediation)
  if (v.evidence) parts.push('evidence=' + v.evidence)
  if (v.measuredBy) parts.push('measuredBy=' + v.measuredBy)
  return parts.join(' ').replace(/\s+/g, ' ').trim()
}

export function stringifyValue(v: unknown): string {
  return typeof v === 'string' ? v : stableStringify(v)
}
