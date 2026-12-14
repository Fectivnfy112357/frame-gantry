import assert from 'node:assert/strict'
import { test } from 'node:test'
import { execFileSync, spawnSync } from 'node:child_process'
import { BUILTIN_PRIMITIVES, checkSolveArm } from '@framegantry/compiler'
import { describe } from '@framegantry/sdk'

test('装配声明公开预算与求解绑定的上限一致', () => {
  const { assemblyVersion, solve } = describe().assembly
  assert.match(assemblyVersion, /^qpa\//)
  assert.equal(solve.L1.errorBound.exclusiveMinimum, 0)
  const budget = (budgetMs: number) =>
    checkSolveArm(
      {
        path: 'a',
        component: { id: 'layout.two-column', version: '1.0.0' },
        stage: 'dom',
        solve: { level: 'L2', budgetMs }
      },
      '/components/0'
    )
  assert.deepEqual(budget(solve.L2.budgetMs.maximum), [])
  assert.equal(budget(solve.L2.budgetMs.maximum + 1)[0]?.code, 'E_ASM_SOLVE_BUDGET')
})

test('UT-SDK-DESCRIBE-01 describe covers builtin and doc schema sets bidirectionally', () => {
  const output = execFileSync(
    process.execPath,
    ['--experimental-strip-types', 'src/tooling/scripts/sdk-describe-sync.mjs'],
    { encoding: 'utf8' }
  )
  assert.match(output, /sdk:describe-sync PASS primitives=25 authoring=32 docKinds=11/)
  const doc = describe() as { namespaces: Array<{ namespace: string; member: string }> }
  const actual = BUILTIN_PRIMITIVES.map((x) => x.name).sort()
  const projected = doc.namespaces
    .slice(0, actual.length)
    .map((x) => x.namespace + '.' + x.member)
    .sort()
  assert.deepEqual(projected, actual)
})

test('GT-SDK-DESCRIBE-SYNC-01 uncovered optional parameter is rejected by the same checker', () => {
  const result = spawnSync(
    process.execPath,
    ['--experimental-strip-types', 'src/tooling/scripts/sdk-describe-sync.mjs', '--probe-uncovered'],
    { encoding: 'utf8' }
  )
  assert.equal(result.status, 1)
  assert.ok(result.stderr.includes('NEGATIVE-PROBE FAIL (synthetic uncovered parameter rejected)'))
  assert.ok(result.stderr.includes('unclassifiedValue needs required, a real default, or a declared branch group'))
})
