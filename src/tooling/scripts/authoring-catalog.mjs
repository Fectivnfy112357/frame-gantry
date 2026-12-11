#!/usr/bin/env node
// 从 packages/engine/authoring/src/catalog.ts 生成 catalog.json（describe 的机器可读参数面）。
//
// 为什么要生成物而不是让 sdk 深导入：包根只允许 6 个导出（设计 §2.7.2），
// 而 describe 需要 31 个成员的参数面/默认值/错误码。生成物是「源码的投影」，
// 判据是 tests/unit/authoring/catalog.test.ts 的源码 ↔ JSON 双向一致（缺一条即红）。
//
// 只读、不联网、从仓库根跑：npm run authoring:catalog。
import { writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../../..')
const { catalogEntries } = await import(join(root, 'packages/engine/authoring/src/catalog.ts'))

const entries = catalogEntries().map((spec) => ({
  name: spec.name,
  dir: spec.dir,
  summary: spec.summary,
  level: spec.level,
  since: spec.since,
  params: spec.params,
  defaults: spec.defaults,
  errors: [...spec.errors]
}))

const target = join(root, 'packages/engine/authoring/catalog.json')
writeFileSync(target, JSON.stringify({ version: '1.0.0', members: entries }, null, 2) + '\n', 'utf8')
console.log('authoring:catalog  ' + entries.length + ' members → ' + target)
