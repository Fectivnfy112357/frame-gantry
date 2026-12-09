import { fileURLToPath } from 'node:url'
import test from 'node:test'
import assert from 'node:assert/strict'

import { rmSync } from 'node:fs'
import { join } from 'node:path'
import { lockedSpawnSync } from '../helpers/render-lock.ts'
const root = fileURLToPath(new URL('../../', import.meta.url))

/**
 * GT-G19-01（CLI 级注入）：组件声明了 frame 3 的切点，但画面没有对应变化。
 * 这是「四类注入」里唯一还没有 CLI 级证据的一类（死帧/黑场/颜色已有 SIL 夹具）。
 */
test('GT-G19-01 声明切点但整片无对应跳变 → G19/CUT-MISSING block', () => {
  // 固定 out 目录必须每轮清空：并行/重跑时残留的 frames 与日志会让裁决不可复现（P2-B）。
  rmSync(join(root, 'out/gates/cut-missing'), { recursive: true, force: true })
  const res = lockedSpawnSync(
    process.execPath,
    [
      '--experimental-strip-types',
      'packages/sdk/cli/src/index.ts',
      'full',
      '--project',
      'tests/fixtures/projects/fx-cut-missing.json',
      '--out',
      'out/gates/cut-missing',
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
  const payload = JSON.parse(line) as {
    exitCode: number
    verdicts: Array<{ gateId: string; ruleId: string; status: string }>
  }
  const hit = payload.verdicts.find((v) => v.ruleId === 'G19/CUT-MISSING')
  assert.ok(hit, JSON.stringify(payload.verdicts.filter((v) => v.gateId === 'G19')))
  assert.equal(hit?.status, 'block')
  assert.equal(payload.exitCode, 10)
})
