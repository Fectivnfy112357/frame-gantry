#!/usr/bin/env node
// 原 Phase E 交付物⑦ / development §6.7 的落地：CI 全量流水线。
//
// 本仓没有远端 CI 服务与 workflow，因此这里给的是「判据与 CI 完全相同」的本地等价入口：
// 顺序执行、失败即停、逐步打印耗时与退出码。接上真正的 CI 时只调用这一个入口即可，
// 不要在 YAML 里重抄一遍步骤（抄一份就会与这里漂移）。
import { spawnSync } from 'node:child_process'

const STEPS = [
  ['verify', 'typecheck → lint → format:check → depcruise → spec:sync → md:lint'],
  ['build', 'tsc -p tsconfig.json'],
  ['test', 'L1 单元 + L2 契约'],
  ['test:gates', 'L3 门禁（真 Chrome）'],
  ['test:silent', '六类宿主静默失败的期望矩阵（真 CLI 全链路）'],
  ['test:e2e', 'L4 端到端（真 Chrome + 真 ffmpeg）']
]

// 可选：只跑指定步骤（CI 分片 / 本地只验一个环节时用），未知步骤名直接报错而不是静默跳过。
const onlyArg = process.argv.indexOf('--only')
const only = onlyArg >= 0 ? process.argv.slice(onlyArg + 1) : []
if (only.length > 0) {
  const known = new Set(STEPS.map(([script]) => script))
  const unknown = only.filter((s) => !known.has(s))
  if (unknown.length > 0) {
    process.stderr.write('[ci:full] unknown step(s): ' + unknown.join(',') + '\n')
    process.stderr.write('[ci:full] known steps: ' + [...known].join(', ') + '\n')
    process.exit(2)
  }
}
const PLAN = only.length > 0 ? STEPS.filter(([s]) => only.includes(s)) : STEPS

const results = []
let failed = false
for (const [script, what] of PLAN) {
  const startedAt = Date.now()
  process.stdout.write('\n[ci:full] ' + script + ' — ' + what + '\n')
  const res = spawnSync('npm', ['run', '--silent', script], { stdio: 'inherit', env: process.env })
  const durationMs = Date.now() - startedAt
  const code = res.status === null ? 1 : res.status
  results.push({ script, code, durationMs })
  if (code !== 0) {
    process.stdout.write('[ci:full] ' + script + ' 失败（exit ' + code + '），后续步骤不再执行\n')
    failed = true
    break
  }
}

process.stdout.write('\n[ci:full] 汇总\n')
for (const r of results) {
  process.stdout.write(
    '  ' + (r.code === 0 ? 'PASS' : 'FAIL') + '  ' + r.script.padEnd(12) + (r.durationMs / 1000).toFixed(1) + 's\n'
  )
}
const skipped = PLAN.length - results.length
if (skipped > 0) process.stdout.write('  skipped ' + skipped + ' step(s) after the failure\n')
process.exit(failed ? 1 : 0)
