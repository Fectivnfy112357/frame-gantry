import { fileURLToPath } from 'node:url'
import test from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'

test('UT-SCHEMA-10 文档字段表与实现 schema 双向一致（src/tooling/scripts/spec-sync.mjs）', () => {
  const root = fileURLToPath(new URL('../../../', import.meta.url))
  const res = spawnSync(process.execPath, ['--experimental-strip-types', 'src/tooling/scripts/spec-sync.mjs'], {
    cwd: root,
    encoding: 'utf8'
  })
  const out = (res.stdout || '') + (res.stderr || '')
  assert.equal(res.status, 0, out)
  const counts = Object.fromEntries(
    Array.from(out.matchAll(/^\[spec-sync\] (\w+): 字段集合相等 \((\d+) 字段\)$/gm), (match) => [
      match[1],
      Number(match[2])
    ])
  )
  assert.deepEqual(counts, { ComponentManifest: 18, RenderPlan: 23, PlanComponent: 17, ProjectInput: 12 })
})
