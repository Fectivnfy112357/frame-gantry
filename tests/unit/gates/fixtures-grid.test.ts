import { fileURLToPath } from 'node:url'
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, readdirSync, existsSync } from 'node:fs'
import { join } from 'node:path'

const root = fileURLToPath(new URL('../../../', import.meta.url))
const faultsDir = join(root, 'tests/fixtures/faults')

function assertedKeys(c: Record<string, unknown>): Set<string> {
  const keys = new Set<string>()
  for (const k of Object.keys((c.expect as Record<string, string>) ?? {})) keys.add(k)
  for (const k of (c.expectPass as string[]) ?? []) keys.add(k)
  for (const k of Object.keys((c.expectStatus as Record<string, string>) ?? {})) keys.add(k)
  // 非门禁断言：由结构性字段覆盖（browserStarts→assertSingleRender，fingerprint→expectFingerprintStatus，ready/checkOk→expectJson）
  if (c.assertSingleRender) keys.add('browserStarts')
  if (c.expectFingerprintStatus) keys.add('fingerprint')
  for (const j of (c.expectJson as Array<{ pointer: string }>) ?? []) {
    keys.add(j.pointer.includes('readyResolved') ? 'ready' : 'checkOk')
  }
  return keys
}

/**
 * UT-FIX-02：期望矩阵是数据，缺格即失败。
 * 每个 fixture 的 docExpected 里出现的每个门禁，必须被 expect / expectPass / expectStatus 之一断言，
 * 或显式登记在 knownGaps 并写明理由。新增门禁不补格 → 这条测试失败。
 */
test('UT-FIX-02 六个 fixture 的期望矩阵没有未登记的缺格', () => {
  const fixtures = readdirSync(faultsDir).filter((n) => existsSync(join(faultsDir, n, 'expectations.json')))
  const required = [
    'fx-silent-black',
    'fx-no-root',
    'fx-no-notimeline',
    'fx-lint-error',
    'fx-font-fallback',
    'fx-no-observation'
  ]
  for (const r of required) assert.ok(fixtures.includes(r), 'SIL-01..06 的 fixture 必须有 expectations.json: ' + r)
  assert.ok(fixtures.length >= 6, '至少要覆盖六类静默失败')
  const problems: string[] = []
  let totalCells = 0
  for (const f of fixtures) {
    const spec = JSON.parse(readFileSync(join(faultsDir, f, 'expectations.json'), 'utf8'))
    assert.ok(Array.isArray(spec.cases) && spec.cases.length > 0, f + ' 必须有 cases')
    for (const c of spec.cases) {
      const keys = assertedKeys(c)
      const gaps = (c.knownGaps as Record<string, string>) ?? {}
      for (const k of Object.keys((c.docExpected as Record<string, string>) ?? {})) {
        totalCells++
        if (keys.has(k)) continue
        if (gaps[k] && String(gaps[k]).trim().length > 10) continue
        problems.push(f + '/' + c.id + ': docExpected.' + k + ' 既未断言也未登记缺格理由')
      }
    }
  }
  assert.deepEqual(problems, [])
  assert.ok(totalCells >= 30, '期望矩阵规模不足：' + totalCells)
})

test('UT-FIX-02b SIL 用例编号齐全（文档 §4.5 的 23 个 caseId）', () => {
  const want = [
    'SIL-01-a',
    'SIL-01-b',
    'SIL-01-c',
    'SIL-01-d',
    'SIL-01-e',
    'SIL-01-f',
    'SIL-02-a',
    'SIL-02-b',
    'SIL-02-c',
    'SIL-03-a',
    'SIL-03-b',
    'SIL-03-c',
    'SIL-04-a',
    'SIL-04-b',
    'SIL-04-c',
    'SIL-05-a',
    'SIL-05-b',
    'SIL-05-c',
    'SIL-05-d',
    'SIL-06-a',
    'SIL-06-b',
    'SIL-06-c',
    'SIL-06-d'
  ]
  const present = new Set<string>()
  for (const f of readdirSync(faultsDir)) {
    const p = join(faultsDir, f, 'expectations.json')
    if (!existsSync(p)) continue
    const spec = JSON.parse(readFileSync(p, 'utf8'))
    for (const c of spec.cases) present.add(String(c.id))
  }
  const missing = want.filter((id) => !present.has(id))
  assert.deepEqual(missing, [], 'SIL 用例编号必须齐（缺: ' + missing.join(',') + '）')
})
