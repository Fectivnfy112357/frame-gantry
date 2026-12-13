#!/usr/bin/env node
import { fileURLToPath } from 'node:url'
// 本地自测与发布检查共享字段解析器。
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
