#!/usr/bin/env node
import { fileURLToPath } from 'node:url'
// development §2.7 第三条断言：文档字段表 ↔ 实现 schema 的属性集合不得漂移（G30④）。
// 解析与比对只有一份实现（packages/engine/gates/src/publish/contract-sync.ts）：
// 门禁 G30 与这个脚本读同一份逻辑，否则两边会各自漂移，正好绕过它要防的事。
// 数据源是文档原文（不是手抄常量表）：
//   - ComponentManifest：doc/development.md §2.4.1 的字段表
//   - RenderPlan / PlanComponent / ProjectInput：同文件的 TS 接口代码块
import { compareDocsToSchema } from '../../../packages/engine/gates/src/publish/contract-sync.ts'

const root = fileURLToPath(new URL('../../../', import.meta.url))
const sync = compareDocsToSchema(root)

if (!sync.available) {
  console.error('[spec-sync] 文档不可读: ' + (sync.reason ?? 'unknown'))
  process.exit(1)
}

let failed = Boolean(sync.reason)
if (sync.reason) console.error('[spec-sync] 文档结构不可解析: ' + sync.reason)
for (const r of sync.reports) {
  if (r.onlyDoc.length || r.onlySchema.length) {
    failed = true
    console.error('[spec-sync] ' + r.label + ': 漂移')
    console.error('  文档有、schema 无: ' + JSON.stringify(r.onlyDoc))
    console.error('  schema 有、文档无: ' + JSON.stringify(r.onlySchema))
  } else {
    console.log('[spec-sync] ' + r.label + ': 字段集合相等 (' + r.docCount + ' 字段)')
  }
}
process.exit(failed ? 1 : 0)
