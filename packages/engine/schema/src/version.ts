import { PACKAGE_SCOPE } from './naming.ts'

export const SCHEMA_VERSION = '0.3.0' // v0.2→v0.3：Project TimelineNode 加可选 rect，省略仍为整帧
export const PLAN_VERSION = '0.3.0' // v0.2→v0.3：PlanComponent 加 rect/nodeId（只加字段，缺省整帧）
export const MANIFEST_VERSION = '1.2.0' // 1.2.0：加 layout/slots；assets[].kind 扩到 13 值（1.1.0 = kind 字段 + license 可空）
export const SDK_VERSION = '1.0.0'
export { PACKAGE_SCOPE }

export function major(v: string): number {
  const n = Number.parseInt(String(v).split('.')[0] ?? '', 10)
  return Number.isNaN(n) ? -1 : n
}

/** 豁免在截止版本仍生效，版本非法时拒绝。 */
export function waiverIsCurrent(expires: string, current: string): boolean {
  const release = /^(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)$/
  if (typeof expires !== 'string' || typeof current !== 'string') return false
  if (!release.test(expires) || !release.test(current)) return false
  const end = expires.split('.').map(BigInt)
  const now = current.split('.').map(BigInt)
  for (const [i, value] of end.entries()) {
    if (value !== now[i]) return value > now[i]!
  }
  return true
}
