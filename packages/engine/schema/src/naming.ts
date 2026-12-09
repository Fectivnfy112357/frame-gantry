// 〔占位·D6〕包名与命名空间未裁（架构 14.4 第 6 项）。
// 全仓只有这一处允许出现包前缀字面量（CT-SCHEMA-09 断言源码范围内出现 ≤ 1 次）。
export const PACKAGE_SCOPE = '@framegantry' as const
export const RUNTIME_GLOBAL = '__renderSdk'
export const scopedName = (pkg: string) => PACKAGE_SCOPE + '/' + pkg
