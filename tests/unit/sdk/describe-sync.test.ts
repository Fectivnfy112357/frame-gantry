import assert from 'node:assert/strict'
import { test } from 'node:test'
import { execFileSync, spawnSync } from 'node:child_process'
import { BUILTIN_PRIMITIVES } from '@framegantry/compiler'
import { describe } from '@framegantry/sdk'

test('UT-SDK-DESCRIBE-01 describe covers builtin and doc schema sets bidirectionally', () => {
  const output = execFileSync(
    process.execPath,
    ['--experimental-strip-types', 'src/tooling/scripts/sdk-describe-sync.mjs'],
    { encoding: 'utf8' }
  )
  assert.match(output, /sdk:describe-sync PASS primitives=25 authoring=31 docKinds=11/)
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
