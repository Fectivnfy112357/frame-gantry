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

/**
 * B5 的「--help 可见」与 B9 的「写清哪段不跑」都要能机检：
 * 缺一项就说明帮助文本与实现又分叉了。
 */
test('UT-CLI-01 --help 列出 P2 的四个新参数并写清 render 不跑 PUB 段', () => {
  const r = cli(['--help'])
  assert.equal(r.code, 0)
  assert.match(r.stdout, /--stall-gap/)
  assert.match(r.stdout, /--range/)
  assert.match(r.stdout, /--segments/)
  assert.match(r.stdout, /--capture-backend/)
  assert.match(r.stdout, /PUB/)
})

/**
 * B5：非法 stall-gap 走用法错误 20，**不得**静默回落到默认值。
 * 这里刻意用一个不存在的工程：校验必须在读工程之前就失败，才证明它没有先跑起来。
 */
test('GT-CLI-STALL-GAP 非法 --stall-gap → 退出码 20，不回落默认', () => {
  for (const bad of ['-1', '0', 'abc', '1.5']) {
    const r = cli(['render', '--project', 'tests/fixtures/projects/does-not-exist.json', '--stall-gap', bad])
    assert.equal(r.code, 20, bad + ': ' + r.stderr)
    assert.match(r.stderr, /stall-gap/)
  }
})

test('GT-CLI-CAPTURE-BACKEND 非法 --capture-backend → 退出码 20', () => {
  const r = cli(['render', '--project', 'tests/fixtures/projects/does-not-exist.json', '--capture-backend', 'gpu'])
  assert.equal(r.code, 20, r.stderr)
  assert.match(r.stderr, /CAPTURE_BACKEND|capture/)
})

test('GT-CLI-RANGE 与 --segments 互斥（两个都给 → 20）', () => {
  const r = cli([
    'render',
    '--project',
    'tests/fixtures/projects/does-not-exist.json',
    '--range',
    '0:10',
    '--segments',
    '0:5,6:10'
  ])
  assert.equal(r.code, 20, r.stderr)
  assert.match(r.stderr, /mutually exclusive/i)
})
