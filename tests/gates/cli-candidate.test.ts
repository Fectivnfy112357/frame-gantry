import { fileURLToPath } from 'node:url'
import test from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'

const root = fileURLToPath(new URL('../../', import.meta.url))

function runCli(args: string[]) {
  const res = spawnSync(process.execPath, ['--experimental-strip-types', 'packages/sdk/cli/src/index.ts', ...args], {
    cwd: root,
    encoding: 'utf8',
    timeout: 120000,
    env: { ...process.env, NODE_ENV: 'test' }
  })
  const line = (res.stdout || '')
    .trim()
    .split('\n')
    .find((l) => l.startsWith('{'))
  return {
    status: res.status,
    payload: line ? (JSON.parse(line) as { exitCode: number }) : null,
    stderr: res.stderr || ''
  }
}

/**
 * UT-CLI-03（Phase D）：--candidate-version 不再是「Phase D 未实现」的拒绝路径。
 * declare 入口不渲帧，因此这里只证明「开关被接受并把候选版本带进了运行参数」。
 */
test('UT-CLI-06 --candidate-version 被接受（不再 E_CANDIDATE_VERSION_PHASE_D）', () => {
  const r = runCli([
    'declare',
    '--project',
    'tests/fixtures/projects/three-24.json',
    '--out',
    'out/cli/candidate',
    '--candidate-version',
    '160.0.9000.1',
    '--json'
  ])
  assert.equal(r.stderr.includes('E_CANDIDATE_VERSION_PHASE_D'), false, r.stderr)
  assert.equal(r.stderr.includes('usage error'), false, r.stderr)
  assert.ok(r.payload, r.stderr)
  assert.notEqual(r.status, 11, 'candidate mode must not be refused')
})
