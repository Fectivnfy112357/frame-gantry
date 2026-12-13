// 全仓只有这一处允许出现包前缀字面量（CT-SCHEMA-09 断言源码范围内出现 ≤ 1 次）。
export const PACKAGE_SCOPE = '@framegantry' as const
export const RUNTIME_GLOBAL = '__renderSdk'
export const scopedName = (pkg: string) => PACKAGE_SCOPE + '/' + pkg
