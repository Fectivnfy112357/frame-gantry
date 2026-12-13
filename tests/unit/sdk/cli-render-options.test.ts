import test from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('../../../', import.meta.url))

function cli(args: string[]): { code: number | null; stdout: string; stderr: string } {
  const r = spawnSync(process.execPath, ['--experimental-strip-types', 'packages/sdk/cli/src/index.ts', ...args], {
    cwd: root,
    encoding: 'utf8',
    env: { ...process.env, NODE_ENV: 'test' }
  })
  return { code: r.status, stdout: r.stdout || '', stderr: r.stderr || '' }
}

test('UT-CLI-ASSEMBLY-01 唯一入口只接受装配参数', () => {
  const help = cli(['--help'])
  assert.match(help.stdout, /--assembly/)
  for (const key of ['--project', '--stdin', '--primitive', '--components-dir', '--candidate']) {
    assert.ok(!help.stdout.includes(key))
    assert.equal(cli(['render', '--assembly', 'a.json', key, 'x']).code, 20)
  }
})

test('UT-CLI-ASSEMBLY-02 不提供旧动词和测试注入开关', () => {
  for (const cmd of ['declare', 'probe', 'full']) assert.equal(cli([cmd, '--assembly', 'x.json']).code, 20)
  for (const name of ['--inject', '--register-baseline', '--force', '--candidate-version'])
    assert.equal(cli(['render', name, 'x']).code, 20)
})
test('UT-CLI-ASSEMBLY-03 必须显式提供装配图', () => {
  const res = cli(['render', '--json'])
  assert.equal(res.code, 20)
  assert.match(res.stderr, /needs --assembly/)
})
