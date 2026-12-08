import test from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, readFileSync, statSync, rmSync } from 'node:fs'
import { join } from 'node:path'

import { lockedSpawnSync } from '../helpers/render-lock.ts'
const root = new URL('../../', import.meta.url).pathname
const cli = join(root, 'packages/cli/src/index.ts')

function runCli(args: string[], env: Record<string, string> = { NODE_ENV: 'test' }) {
  const res = lockedSpawnSync(process.execPath, ['--experimental-strip-types', cli, ...args], {
    cwd: root,
    encoding: 'utf8',
    timeout: 300000,
    env: { ...process.env, ...env }
  })
  return { code: res.status, out: (res.stdout || '') + (res.stderr || '') }
}

/** §3.1 退出码表：20 用法 / 10 门禁 / 12 产物但不可标合格 / 11 拒绝执行 / 13 工具异常。 */
test('UT-CLI-02 退出码按 §3.1 表映射', () => {
  assert.equal(runCli(['full']).code, 20, '缺 --project → 20')
  assert.equal(runCli(['full', '--project', 'no/such.json']).code, 20, '读不到工程 → 20')
  assert.equal(
    runCli(['declare', '--project', 'fixtures/gates/g01/must-fail/odd-width.json', '--out', 'out/cli/block', '--json'])
      .code,
    10,
    'G1 阻断 → 10'
  )
  // §4.3 G31(5)：needs-evidence 存在时 G31 阻断 → 10；只有「留痕放行」之后才是 12。
  // 这是 §3.1（12 = 产物存在但不可标合格）与 §4.3（G31 阻断 needs-evidence）之间的口径差，已列入文档待改清单。
  assert.equal(
    runCli(['full', '--project', 'fixtures/projects/valid-open.json', '--out', 'out/cli/f2', '--json']).code,
    10,
    '存在 needs-evidence → G31 阻断 → 10'
  )
  // 契约覆盖 shot.open 之后 G25 对 valid-open 已全绿（无 CONTRACT-MISSING、无 FRAMEWORK-TOUCHED）：
  // 剩下的阻断来自 PUB 段三道具名未实现的门（G26/G28/G30）与入口相关的 G17/G21，G31 因此仍 block → 10。
  assert.equal(
    runCli(['full', '--project', 'fixtures/projects/valid-open.json', '--out', 'out/cli/f2-blocked', '--json']).code,
    10,
    '仍有未实现门 → G31 阻断 → 10'
  )
  // 只有把这些门用 --force 留痕放行，才落到 12（产物存在但不可标合格）。
  assert.equal(
    runCli([
      'full',
      '--project',
      'fixtures/projects/valid-open.json',
      '--out',
      'out/cli/f2-forced',
      '--force',
      'G31',
      '--reason',
      'CLI contract: recorded delivery',
      '--json'
    ]).code,
    12,
    '留痕放行后 → 12（不可标合格）'
  )
  // 对已经全绿的门再 force 一次不改变结论（仍 12），用于证明 force 不会把 12 变 10。
  assert.equal(
    runCli([
      'full',
      '--project',
      'fixtures/projects/valid-open.json',
      '--out',
      'out/cli/f2-forced2',
      '--force',
      'G25',
      '--reason',
      'harmless',
      '--force',
      'G31',
      '--reason',
      'recorded',
      '--json'
    ]).code,
    12,
    'force 一个全绿的门仍是 12'
  )
  // Phase B 起 mp4 已支持；仍属 F3 的是「不支持的渲染后端」
  assert.equal(
    runCli([
      'full',
      '--project',
      'fixtures/projects/valid-open.json',
      '--backend',
      'chrome-gpu',
      '--out',
      'out/cli/refuse'
    ]).code,
    11,
    '不支持的渲染后端 → 11'
  )
})

/** §3.1：测试开关只在 NODE_ENV=test 或 --unsafe-test-flags 下生效，生产入口拒绝。 */
test('UT-CLI-03 生产环境使用测试开关被拒（exit 20）', () => {
  const env = { NODE_ENV: 'production' }
  assert.equal(
    runCli(
      ['full', '--project', 'fixtures/projects/fx-no-notimeline.json', '--stall-gap', '3000', '--out', 'out/cli/prod'],
      env
    ).code,
    20
  )
  assert.equal(
    runCli(
      [
        'full',
        '--project',
        'fixtures/projects/fx-lint-error.json',
        '--inject',
        'no-media-id',
        '--out',
        'out/cli/prod2'
      ],
      env
    ).code,
    20
  )
  assert.equal(
    runCli(
      ['full', '--project', 'fixtures/projects/fx-lint-error.json', '--stub-lint-clean', '--out', 'out/cli/prod3'],
      env
    ).code,
    20
  )
  // 显式 --unsafe-test-flags 允许（自测需要），但仍必须留痕
  assert.notEqual(
    runCli(
      [
        'declare',
        '--project',
        'fixtures/projects/valid-open.json',
        '--stall-gap',
        '3000',
        '--unsafe-test-flags',
        '--out',
        'out/cli/unsafe'
      ],
      env
    ).code,
    20
  )
})

/** 故障注入不得擦掉证据：原始日志必须另存 *-full.log 或 *.full.log。 */
test('UT-CLI-04 --inject empty-log 保留原始日志（证据不可被产品自己擦掉）', () => {
  const outDir = 'out/cli/evidence'
  rmSync(join(root, outDir), { recursive: true, force: true })
  const r = runCli([
    'full',
    '--project',
    'fixtures/projects/fx-no-observation.json',
    '--inject',
    'empty-log',
    '--out',
    outDir,
    '--json'
  ])
  assert.ok(r.code === 10 || r.code === 12, r.out)
  const empty = join(root, outDir, 'hyperframes.log')
  const full = join(root, outDir, 'hyperframes.full.log')
  assert.ok(existsSync(full), '必须保留原始日志 hyperframes.full.log')
  assert.ok(statSync(full).size > 0, '原始日志不能为空')
  assert.equal(readFileSync(empty, 'utf8').length, 0, '被测日志应为空（故障注入结果）')
})

/** 非 --json 输出必须走 §2.2 消息模板（含 remediation / evidence / measuredBy）。 */
test('UT-CLI-05 人类可读输出使用 formatGateError 模板', () => {
  const r = runCli(['declare', '--project', 'fixtures/gates/g01/must-fail/odd-width.json', '--out', 'out/cli/human'])
  assert.match(r.out, /\[G1\/SCHEMA-DIM\]/)
  assert.match(r.out, /object=project:/)
  assert.match(r.out, /remediation=/)
})
