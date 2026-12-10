import { fileURLToPath } from 'node:url'
import test from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, readFileSync, statSync, rmSync } from 'node:fs'
import { join } from 'node:path'

// 有界渲染池（4 槽位）：只断言退出码与指纹字段，不依赖渲染时序。
import { pooledSpawnSync } from '../helpers/render-lock.ts'
const root = fileURLToPath(new URL('../../', import.meta.url))
const cli = join(root, 'packages/sdk/cli/src/index.ts')

function runCli(args: string[], env: Record<string, string> = { NODE_ENV: 'test' }) {
  const res = pooledSpawnSync(process.execPath, ['--experimental-strip-types', cli, ...args], {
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
    runCli([
      'declare',
      '--project',
      'tests/fixtures/gates/g01/must-fail/odd-width.json',
      '--out',
      'out/cli/block',
      '--json'
    ]).code,
    10,
    'G1 阻断 → 10'
  )
  // §4.3 G31(5)：needs-evidence 存在时 G31 阻断 → 10；只有「留痕放行」之后才是 12。
  // 这是 §3.1（12 = 产物存在但不可标合格）与 §4.3（G31 阻断 needs-evidence）之间的口径差，已列入文档待改清单。
  assert.equal(
    runCli(['full', '--project', 'tests/fixtures/projects/valid-open.json', '--out', 'out/cli/f2', '--json']).code,
    10,
    '存在 needs-evidence → G31 阻断 → 10'
  )
  // 阻断来源有两类：① 入口相关的 G17/G21 与 PUB 段未实现门（G28/G30）；② 工作树相对基线改过 packages/** 时的 G25⑥。
  // 两类都未被 force 时 → 10；只 force G31 不够（它不能绕过别的门的 block，故这里同时 force G25）。
  assert.equal(
    runCli(['full', '--project', 'tests/fixtures/projects/valid-open.json', '--out', 'out/cli/f2-blocked', '--json'])
      .code,
    10,
    '仍有未实现门/框架 diff → G31 阻断 → 10'
  )
  assert.equal(
    runCli([
      'full',
      '--project',
      'tests/fixtures/projects/valid-open.json',
      '--out',
      'out/cli/f2-forced',
      '--force',
      'G25',
      '--reason',
      'CLI contract: framework change recorded',
      '--force',
      'G31',
      '--reason',
      'CLI contract: recorded delivery',
      '--json'
    ]).code,
    12,
    '阻断门也留痕放行后 → 12（不可标合格）'
  )
  // Phase B 起 mp4 已支持；仍属 F3 的是「不支持的渲染后端」
  assert.equal(
    runCli([
      'full',
      '--project',
      'tests/fixtures/projects/valid-open.json',
      '--backend',
      'chrome-gpu',
      '--out',
      'out/cli/refuse'
    ]).code,
    11,
    '不支持的渲染后端 → 11'
  )
})

/**
 * §3.1：测试开关只在 NODE_ENV=test 或 --unsafe-test-flags 下生效，生产入口拒绝。
 *
 * P2 / B5 之后 --stall-gap 已从 TEST_ONLY_FLAGS 移出、成为正式参数（缺省按段推导），
 * 因此它不再是这条规则的取证对象——旧断言（生产环境 + --stall-gap → 20）随契约变更失效，
 * 不是行为回归。仍在名单里的是 --inject 这一类，用它们取证，并加一条对照断言：
 * 同一生产环境下 --stall-gap 不得再触发「test-only flags」拒绝。
 */
test('UT-CLI-03 生产环境使用测试开关被拒（exit 20）', () => {
  const env = { NODE_ENV: 'production' }
  const injected = runCli(
    [
      'full',
      '--project',
      'tests/fixtures/projects/fx-no-notimeline.json',
      '--inject',
      'no-media-id',
      '--out',
      'out/cli/prod'
    ],
    env
  )
  assert.equal(injected.code, 20, '测试开关在生产环境必须被拒：' + injected.out)
  assert.match(injected.out, /test-only flags/, '拒绝理由必须是「测试开关」，不是别的用法错误')
  // 对照（B5）：--stall-gap 已是正式参数，生产环境不再按测试开关拒绝；
  // 它先走到「读不到工程」的用法错误，说明没有命中 TEST_ONLY_FLAGS 分支。
  const stallGap = runCli(
    [
      'full',
      '--project',
      'tests/fixtures/projects/does-not-exist.json',
      '--stall-gap',
      '3000',
      '--out',
      'out/cli/prod-stall'
    ],
    env
  )
  assert.equal(stallGap.code, 20)
  assert.doesNotMatch(stallGap.out, /test-only flags/, '--stall-gap 不得再按测试开关拒绝：' + stallGap.out)
  assert.equal(
    runCli(
      [
        'full',
        '--project',
        'tests/fixtures/projects/fx-lint-error.json',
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
      [
        'full',
        '--project',
        'tests/fixtures/projects/fx-lint-error.json',
        '--stub-lint-clean',
        '--out',
        'out/cli/prod3'
      ],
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
        'tests/fixtures/projects/valid-open.json',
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
    'tests/fixtures/projects/fx-no-observation.json',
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
  const r = runCli([
    'declare',
    '--project',
    'tests/fixtures/gates/g01/must-fail/odd-width.json',
    '--out',
    'out/cli/human'
  ])
  assert.match(r.out, /\[G1\/SCHEMA-DIM\]/)
  assert.match(r.out, /object=project:/)
  assert.match(r.out, /remediation=/)
})

/** §3.2：`--allow-unverified` 是 F2 的唯一留痕出口，落地为一次 G31 的 forcedGate。 */
test('UT-CLI-07 --allow-unverified 把 needs-evidence 留在 forcedGates 里，status 变 unverified', () => {
  rmSync(join(root, 'out/cli/allow-unverified'), { recursive: true, force: true })
  const r = runCli([
    'full',
    '--project',
    'tests/fixtures/projects/valid-open.json',
    '--out',
    'out/cli/allow-unverified',
    '--force',
    'G25',
    '--reason',
    'CLI contract: framework change recorded',
    '--allow-unverified',
    '--json'
  ])
  assert.equal(r.code, 12, r.out)
  const fp = JSON.parse(readFileSync(join(root, 'out/cli/allow-unverified/fingerprint.json'), 'utf8')) as {
    status: string
    forcedGates: Array<{ gateId: string; reason: string; operator: string }>
  }
  assert.equal(fp.status, 'unverified')
  const g31 = fp.forcedGates.find((f) => f.gateId === 'G31')
  assert.ok(g31, 'G31 必须进 forcedGates: ' + JSON.stringify(fp.forcedGates))
  assert.match(g31!.reason, /allow-unverified/)
})

/** `--allow-unverified` 与 `--no-force` 互斥：两个开关同时出现是用法错误。 */
test('UT-CLI-07b --allow-unverified + --no-force → 用法错误 20', () => {
  const r = runCli([
    'full',
    '--project',
    'tests/fixtures/projects/valid-open.json',
    '--out',
    'out/cli/allow-unverified-noforce',
    '--allow-unverified',
    '--no-force',
    '--json'
  ])
  assert.equal(r.code, 20, r.out)
})
