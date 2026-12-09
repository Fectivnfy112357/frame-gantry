import { fileURLToPath } from 'node:url'
import test from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'

const root = fileURLToPath(new URL('../../', import.meta.url))

function selftest(args: string[]) {
  return spawnSync(process.execPath, ['src/tooling/scripts/gate-selftest.mjs', ...args], {
    cwd: root,
    encoding: 'utf8',
    timeout: 300000
  })
}

/**
 * 门禁自测框架必须能证明自己会失败：故意写错期望，退出码必须非 0。
 *
 * R6：这里以前会跑 fx-no-root / fx-no-observation 的**全部** case（5 次 CLI、4 次真渲染），
 * 而 `test:silent --all` 随后把这批整体再跑一遍，等于同一批 case 执行两遍。
 * 本用例要证明的是 evaluate() 的否定路径不是恒绿：两条否定路径（--expect / --expect-status）
 * 各用一个 case 就够；全部 26 个 case 的正向期望仍由 `test:silent --all` 覆盖，
 * 两个套件实际执行的 case id 并集不变 —— 去掉的只是重复执行，不是覆盖。
 * --case 拼错会直接失败（框架侧校验），所以「静默跑 0 个格然后全绿」不成立；
 * 这里再钉一次 ran=1。
 */
test('UT-FIX-05 错误的 --expect 让自测失败（框架不是恒绿）', () => {
  const res = selftest(['--fixture', 'fx-no-root', '--case', 'SIL-02-a', '--expect', 'G1'])
  assert.notEqual(res.status, 0, res.stdout + res.stderr)
  assert.match(res.stdout, /"ok":false|expected block/)
  assert.match(res.stdout, /SUMMARY ran=1 /, '必须真的跑了一个格：' + res.stdout + res.stderr)
})

test('UT-FIX-05b 错误的 --expect-status 让自测失败', () => {
  const res = selftest(['--fixture', 'fx-no-observation', '--case', 'SIL-06-a', '--expect-status', 'G12=pass'])
  assert.notEqual(res.status, 0, res.stdout + res.stderr)
  assert.match(res.stdout, /SUMMARY ran=1 /, '必须真的跑了一个格：' + res.stdout + res.stderr)
})
