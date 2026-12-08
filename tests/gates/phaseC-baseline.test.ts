import test from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { existsSync, readFileSync, rmSync } from 'node:fs'
import { join } from 'node:path'

const root = new URL('../../', import.meta.url).pathname
const ID = 'phase-c-probe'

function cli(args: string[]) {
  const res = spawnSync(process.execPath, ['--experimental-strip-types', 'packages/cli/src/index.ts', ...args], {
    cwd: root, encoding: 'utf8', timeout: 300000, env: { ...process.env, NODE_ENV: 'test' },
  })
  const line = (res.stdout || '').trim().split('\n').find((l) => l.startsWith('{'))
  return { code: res.status, payload: line ? JSON.parse(line) as any : null, raw: (res.stdout || '') + (res.stderr || '') }
}

test('CT-BASELINE-01 --register-baseline 在 C1 自比对下写出 baseline/<id>', () => {
  const out = cli(['full', '--project', 'fixtures/projects/contract-a.json', '--out', 'out/gates/baseline/reg', '--register-baseline', ID, '--json'])
  assert.equal(out.code, 10, out.raw)
  assert.equal(out.payload.baseline, 'baseline/' + ID, JSON.stringify(out.payload))
  const dir = join(root, 'baseline', ID)
  for (const f of ['fingerprint.json', 'frame-file-hashes.ndjson', 'meta.json']) assert.ok(existsSync(join(dir, f)), 'missing ' + f)
  const hashes = readFileSync(join(dir, 'frame-file-hashes.ndjson'), 'utf8').trim().split('\n')
  assert.equal(hashes.length, 4, 'contract-a 是 4 帧')
  const meta = JSON.parse(readFileSync(join(dir, 'meta.json'), 'utf8'))
  assert.equal(meta.frames, 4)
})

test('CT-BASELINE-02 --baseline 读回指纹：C1 且帧哈希一致 → G22/REP-OK pass', () => {
  const out = cli(['full', '--project', 'fixtures/projects/contract-a.json', '--out', 'out/gates/baseline/cmp', '--baseline', ID, '--json'])
  const g22 = (out.payload?.verdicts ?? []).filter((v: any) => v.gateId === 'G22')
  assert.ok(g22.length > 0, out.raw)
  assert.ok(!g22.some((v: any) => v.ruleId === 'G22/REP-BASELINE-INVALID'), JSON.stringify(g22))
  assert.ok(!g22.some((v: any) => v.ruleId === 'G22/REP-BASELINE-DIFF'), JSON.stringify(g22))
  assert.ok(g22.some((v: any) => v.ruleId === 'G22/REP-OK' && v.status === 'pass'), JSON.stringify(g22))
})

test('CT-BASELINE-03 非 C1（关掉自比对）登记被拒：exit 11 且不写目录', () => {
  rmSync(join(root, 'baseline', 'phase-c-refuse'), { recursive: true, force: true })
  const out = cli(['full', '--project', 'fixtures/projects/contract-a.json', '--out', 'out/gates/baseline/refuse', '--register-baseline', 'phase-c-refuse', '--no-self-compare'])
  assert.equal(out.code, 11, out.raw)
  assert.ok(!existsSync(join(root, 'baseline', 'phase-c-refuse')), '被拒绝时不得留下基线目录')
})

test('CT-BASELINE-04 清理探针基线（不留测试产物到仓库里）', () => {
  rmSync(join(root, 'baseline', ID), { recursive: true, force: true })
  assert.equal(existsSync(join(root, 'baseline', ID)), false)
})
