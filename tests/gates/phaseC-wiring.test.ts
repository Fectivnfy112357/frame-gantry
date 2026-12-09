import { fileURLToPath } from 'node:url'
import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

// 有界渲染池（4 槽位）：只断言裁决与退出码，不依赖渲染时序。
import { pooledSpawnSync } from '../helpers/render-lock.ts'
const root = fileURLToPath(new URL('../../', import.meta.url))

function cli(args: string[]) {
  const outAt = args.indexOf('--out')
  if (outAt >= 0 && args[outAt + 1]) rmSync(join(root, args[outAt + 1] as string), { recursive: true, force: true })
  const res = pooledSpawnSync(
    process.execPath,
    ['--experimental-strip-types', 'packages/sdk/cli/src/index.ts', ...args],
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
  return JSON.parse(line) as { exitCode: number; verdicts: Array<{ gateId: string; ruleId: string; status: string }> }
}

const has = (p: { verdicts: Array<{ ruleId: string; status: string }> }, rule: string, status: string) =>
  p.verdicts.some((v) => v.ruleId === rule && v.status === status)

test('G24-RETIRED 真实 full 接受 --access-log/--strict-isolation，但不再参与交付裁决', () => {
  const withLog = cli([
    'full',
    '--project',
    'tests/fixtures/projects/valid-open.json',
    '--out',
    'out/gates/wiring/flags',
    '--access-log',
    'tests/fixtures/gates/g24/live/undeclared.log',
    '--strict-isolation',
    '--json'
  ])
  const withoutLog = cli([
    'full',
    '--project',
    'tests/fixtures/projects/valid-open.json',
    '--out',
    'out/gates/wiring/nolog',
    '--json'
  ])
  for (const p of [withLog, withoutLog]) {
    assert.equal(
      p.verdicts.filter((v) => v.gateId === 'G24').length,
      0,
      JSON.stringify(p.verdicts.filter((v) => v.gateId === 'G24'))
    )
  }
  assert.equal(withLog.exitCode, withoutLog.exitCode, '访问日志与严格模式不得改变退出码')
  assert.equal(withLog.exitCode, 10, '其余 PUB 段判据仍然拦交付')
})

test('GT-G29-RAW-MAP 真实 full：raw-calls.json 的 file 是真源码路径、line > 0', () => {
  const out = 'out/gates/wiring/rawcall'
  const p = cli(['full', '--project', 'tests/fixtures/projects/fx-rawcall.json', '--out', out, '--json'])
  assert.ok(has(p, 'G29/PUB-THEME-RAW-CALLS', 'block'), JSON.stringify(p.verdicts.filter((v) => v.gateId === 'G29')))
  const calls = JSON.parse(readFileSync(join(root, out, 'raw-calls.json'), 'utf8')) as Array<{
    file: string
    line: number
    count: number
  }>
  assert.equal(calls.length, 1, JSON.stringify(calls))
  assert.ok(calls[0]!.file.endsWith('tests/fixtures/components/effects/rawprobe/src/index.ts'), calls[0]!.file)
  assert.ok(calls[0]!.line > 0, 'line 必须是映射出来的源码行号')
  assert.ok(calls[0]!.count >= 1)
})

test('GR-G29-RAW-MAP 用真实映射出的 file:line 登记 waiver → 不阻断（且不再 unmapped）', () => {
  const out = 'out/gates/wiring/rawcall'
  const calls = JSON.parse(readFileSync(join(root, out, 'raw-calls.json'), 'utf8')) as Array<{
    file: string
    line: number
  }>
  const target = calls[0]!.file + ':' + calls[0]!.line
  mkdirSync(join(root, out), { recursive: true })
  const waiverPath = join(root, out, 'waivers.json')
  writeFileSync(
    waiverPath,
    JSON.stringify(
      [
        {
          subject: 'alice',
          approver: 'bob',
          expiresAtVersion: '9.9.9',
          gateId: 'G29',
          ruleId: 'G29/PUB-THEME-RAW-CALLS',
          target
        }
      ],
      null,
      2
    )
  )
  const p = cli([
    'full',
    '--project',
    'tests/fixtures/projects/fx-rawcall.json',
    '--out',
    'out/gates/wiring/rawcall-waived',
    '--waivers',
    waiverPath,
    '--json'
  ])
  const g29 = p.verdicts.filter((v) => v.gateId === 'G29')
  assert.ok(!g29.some((v) => v.ruleId === 'G29/PUB-THEME-RAW-CALLS' && v.status === 'block'), JSON.stringify(g29))
  assert.ok(!g29.some((v) => v.ruleId === 'G29/PUB-RAW-UNMAPPED'), JSON.stringify(g29))
})

test('GT-G25-CONTRACT-WIRE 传 --contract-tests 后不再报 AUDIT-INPUT-MISSING / CONTRACT-MISSING', () => {
  const dir = join(root, 'out/gates/wiring')
  mkdirSync(dir, { recursive: true })
  const reportPath = join(dir, 'contract-wiring.json')
  const runs = ['dark-grid', 'light-editorial'].flatMap((theme) =>
    ['s1', 's2'].map((subject) => ({ theme, subject, passed: true }))
  )
  writeFileSync(reportPath, JSON.stringify([{ componentId: 'layout.two-column', version: '1.0.0', runs }], null, 2))
  const p = cli([
    'full',
    '--project',
    'tests/fixtures/projects/contract-a.json',
    '--out',
    'out/gates/wiring/contract',
    '--contract-tests',
    reportPath,
    '--json'
  ])
  const g25 = p.verdicts.filter((v) => v.gateId === 'G25')
  assert.ok(!g25.some((v) => v.ruleId === 'G25/PUB-CONTRACT-MISSING'), JSON.stringify(g25))
  assert.ok(!g25.some((v) => v.ruleId === 'G25/PUB-AUDIT-INPUT-MISSING'), JSON.stringify(g25))
  assert.ok(!g25.some((v) => v.ruleId === 'G25/PUB-SOURCE-UNAVAILABLE'), JSON.stringify(g25))
})

test('GT-G25-BARREL-CLI 真实 full 链路：barrel 组件被 PUB-BARREL-IMPORT 拦住', () => {
  const dir = join(root, 'out/gates/wiring/barrel-proj')
  mkdirSync(dir, { recursive: true })
  const projectPath = join(dir, 'project.json')
  writeFileSync(
    projectPath,
    JSON.stringify(
      {
        id: 'fx-barrel',
        fps: 24,
        width: 320,
        height: 240,
        durationFrames: 4,
        seed: 7,
        theme: { base: 'dark-grid' },
        timeline: [
          {
            id: 'main',
            component: { id: 'shot.barrel', version: '1.0.0' },
            startFrame: 0,
            durationFrames: 4,
            slots: {}
          }
        ]
      },
      null,
      2
    )
  )
  // 组件是仓库内夹具（tests/fixtures/components/shots/barrel，带 .fixture），测试只写工程文件，不改仓库
  const p = cli(['full', '--project', projectPath, '--out', 'out/gates/wiring/barrel', '--json'])
  const g25 = p.verdicts.filter((v) => v.gateId === 'G25')
  assert.ok(
    g25.some((v) => v.ruleId === 'G25/PUB-BARREL-IMPORT' && v.status === 'block'),
    JSON.stringify(g25)
  )
  assert.ok(!g25.some((v) => v.ruleId === 'G25/PUB-SOURCE-UNAVAILABLE'), '真实链路必须拿到 componentDirs')
})
