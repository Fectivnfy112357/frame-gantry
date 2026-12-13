#!/usr/bin/env node
// 从成员定义生成能力目录，供 SDK 查询参数、默认值和错误码。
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
