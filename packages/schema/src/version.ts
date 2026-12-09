import { PACKAGE_SCOPE } from './naming.ts'

export const SCHEMA_VERSION = '0.2.0'
export const PLAN_VERSION = '0.2.0' // v0.1→v0.2 拆分 composition/output 尺寸并新增 reproStrategy（§2.3.1）
export const MANIFEST_VERSION = '1.1.0' // 1.1.0：assets[].kind 新增封闭枚举；license 改为可空（只作来源溯源）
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
