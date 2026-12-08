import test from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'

const root = new URL('../../', import.meta.url).pathname

function selftest(args: string[]) {
  return spawnSync(process.execPath, ['tools/gate-selftest.mjs', ...args], {
    cwd: root,
    encoding: 'utf8',
    timeout: 300000
  })
}

/** 门禁自测框架必须能证明自己会失败：故意写错期望，退出码必须非 0。 */
test('UT-FIX-05 错误的 --expect 让自测失败（框架不是恒绿）', () => {
  const res = selftest(['--fixture', 'fx-no-root', '--expect', 'G1'])
  assert.notEqual(res.status, 0, res.stdout + res.stderr)
  assert.match(res.stdout, /"ok":false|expected block/)
})

test('UT-FIX-05b 错误的 --expect-status 让自测失败', () => {
  const res = selftest(['--fixture', 'fx-no-observation', '--expect-status', 'G12=pass'])
  assert.notEqual(res.status, 0, res.stdout + res.stderr)
})
