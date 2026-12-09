import { fileURLToPath } from 'node:url'
import test from 'node:test'
import assert from 'node:assert/strict'

import { rmSync } from 'node:fs'
import { join } from 'node:path'
import { lockedSpawnSync } from '../helpers/render-lock.ts'
const root = fileURLToPath(new URL('../../', import.meta.url))

function runFull(project: string, outDir: string) {
  // 固定 out 目录每轮清空（P2-B）：避免上一轮残留的 frames / 日志被当成本轮观measure。
  rmSync(join(root, outDir), { recursive: true, force: true })
  const res = lockedSpawnSync(
    process.execPath,
    [
      '--experimental-strip-types',
      'packages/sdk/cli/src/index.ts',
      'full',
      '--project',
      project,
      '--out',
      outDir,
      '--json'
    ],
    {
      cwd: root,
      encoding: 'utf8',
      timeout: 300000,
      env: { ...process.env, NODE_ENV: 'test' }
    }
  )
  const line = (res.stdout || '')
    .trim()
    .split('\n')
    .find((l) => l.startsWith('{'))
  assert.ok(line, (res.stdout || '') + (res.stderr || ''))
  return JSON.parse(line) as { verdicts: Array<{ gateId: string; ruleId: string; status: string; current?: string }> }
}

/** GT-G03-08（真实链路）：组件读未声明 token → 渲染期守卫记录 → G3b block。 */
test('GT-G03-08 真实渲染里读未声明 token → G3/THEME-UNAUTHORIZED-READ block', () => {
  const payload = runFull('tests/fixtures/projects/fx-theme-rogue.json', 'out/gates/g3b-live')
  const hit = payload.verdicts.find((v) => v.ruleId === 'G3/THEME-UNAUTHORIZED-READ')
  assert.ok(hit, JSON.stringify(payload.verdicts.filter((v) => v.gateId === 'G3')))
  assert.equal(hit?.status, 'block')
  assert.match(String(hit?.current), /color\.accent/)
})

/** GR-G03-03（反向证据）：声明齐全的组件不产生越权读。 */
test('GR-G03-03 声明齐全的组件 → 0 越权读并 pass', () => {
  const payload = runFull('tests/fixtures/projects/valid-open.json', 'out/gates/g3b-clean')
  assert.ok(!payload.verdicts.some((v) => v.ruleId === 'G3/THEME-UNAUTHORIZED-READ'))
  assert.ok(payload.verdicts.some((v) => v.ruleId === 'G3/THEME-GUARD-OK' && v.status === 'pass'))
})
