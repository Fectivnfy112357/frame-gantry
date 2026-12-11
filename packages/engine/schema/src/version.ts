import { PACKAGE_SCOPE } from './naming.ts'

export const SCHEMA_VERSION = '0.3.0' // v0.2→v0.3：Project TimelineNode 加可选 rect，省略仍为整帧
export const PLAN_VERSION = '0.3.0' // v0.2→v0.3：PlanComponent 加 rect/nodeId（只加字段，缺省整帧）
export const MANIFEST_VERSION = '1.2.0' // 1.2.0：加 layout/slots；assets[].kind 扩到 13 值（1.1.0 = kind 字段 + license 可空）
export const SDK_VERSION = '0.1.1'
export { PACKAGE_SCOPE }

/** 主版本相等即兼容（架构 3.3.1：只允许增字段，语义变更须升主版本）。 */
export function isCompatible(a: string, b: string): boolean {
  return major(a) === major(b)
}
export function major(v: string): number {
  const n = Number.parseInt(String(v).split('.')[0] ?? '', 10)
  return Number.isNaN(n) ? -1 : n
}

/** 语义化版本比较：a < b。片段非法按 0 处理（版本号本身已由 schema 正则约束）。 */
export function versionLessThan(a: string, b: string): boolean {
  const pa = String(a)
    .split('.')
    .map((x) => Number.parseInt(x, 10) || 0)
  const pb = String(b)
    .split('.')
    .map((x) => Number.parseInt(x, 10) || 0)
  for (let i = 0; i < Math.max(pa.length, pb.length, 3); i++) {
    const x = pa[i] ?? 0
    const y = pb[i] ?? 0
    if (x !== y) return x < y
  }
  return false
}
