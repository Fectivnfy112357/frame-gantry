#!/usr/bin/env node
import { fileURLToPath } from 'node:url'
// 门禁自测框架（§4.6）：只走 CLI 全链路，不直接调门禁函数。
// 期望矩阵是数据（tests/fixtures/faults/<name>/expectations.json），缺格即失败。
import { readFileSync, existsSync, readdirSync, statSync, rmSync, mkdirSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { spawnSync } from 'node:child_process'

const root = resolve(fileURLToPath(new URL('../../../', import.meta.url)))
// 每次运行独占自己的产物根目录：以前用 out/selftest/<fixture>/<case> 固定路径，
// 两个套件同时在跑就会互相清目录（自测框架的固定 out 目录是渲染锁必须硬互斥的原因之一）。
const outRoot = 'out/selftest/p' + process.pid + '-' + Date.now().toString(36)
const cli = join(root, 'packages/sdk/cli/src/index.ts')

// 与 tests/helpers/render-lock.ts 同一套跨进程渲染池协议（P2-B → R1）。
// 自测矩阵里带 maxDurationMs / --stall-gap 的用例断言的是「渲染行为/时序」，
// 所以这里走独占（先立 .exclusive 挡住新申请，再取满全部 4 个槽位），
// 不走池里的单槽位：CPU 饥饿会把 G15 这类时序判据变成偶发红。
const poolDir = join(root, 'out', '.render-pool')
const POOL_SLOTS = 4
const STALE_MS = 20 * 60 * 1000
const WAIT_MS = 20 * 60 * 1000
const POLL_MS = 25

const slotPath = (i) => join(poolDir, 'slot-' + i)
const exclusivePath = () => join(poolDir, '.exclusive')

function sleepSync(ms) {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms)
}

function existsQuiet(path) {
  try {
    statSync(path)
    return true
  } catch {
    return false
  }
}

function alive(path) {
  if (!existsQuiet(path)) return false
  try {
    if (statSync(path).mtimeMs < Date.now() - STALE_MS) {
      rmSync(path, { recursive: true, force: true })
      return false
    }
  } catch {
    return false
  }
  return true
}

function tryTakeSlot(i) {
  try {
    mkdirSync(slotPath(i), { recursive: false })
    return true
  } catch (err) {
    if (err.code !== 'EEXIST') throw err
    if (alive(slotPath(i))) return false
    try {
      mkdirSync(slotPath(i), { recursive: false })
      return true
    } catch {
      return false // 别人抢先，下一轮再试
    }
  }
}

function withRenderLock(fn) {
  mkdirSync(poolDir, { recursive: true })
  const deadline = Date.now() + WAIT_MS
  for (;;) {
    try {
      mkdirSync(exclusivePath(), { recursive: false })
      break
    } catch (err) {
      if (err.code !== 'EEXIST') throw err
      if (!alive(exclusivePath())) continue
      if (Date.now() > deadline)
        throw new Error('E_RENDER_POOL_TIMEOUT: exclusive marker held for too long', { cause: err })
      sleepSync(POLL_MS)
    }
  }
  const held = []
  try {
    for (let i = 0; i < POOL_SLOTS; i++) {
      for (;;) {
        if (tryTakeSlot(i)) {
          held.push(i)
          break
        }
        if (Date.now() > deadline) throw new Error('E_RENDER_POOL_TIMEOUT: exclusive render wait too long')
        sleepSync(POLL_MS)
      }
    }
    return fn()
  } finally {
    for (const i of held) rmSync(slotPath(i), { recursive: true, force: true })
    rmSync(exclusivePath(), { recursive: true, force: true })
  }
}

function parseArgs(argv) {
  const out = {
    fixture: null,
    all: false,
    case: [],
    expect: [],
    expectPass: [],
    expectStatus: [],
    force: null,
    reason: null,
    stallGap: null,
    stubLint: false,
    inject: [],
    json: false,
    noSelfCompare: false
  }
  for (let i = 0; i < argv.length; i++) {
    const t = argv[i]
    if (t === '--fixture') out.fixture = argv[++i]
    else if (t === '--case') out.case.push(...String(argv[++i]).split(','))
    else if (t === '--all') out.all = true
    else if (t === '--expect') out.expect.push(...String(argv[++i]).split(','))
    else if (t === '--expect-pass') out.expectPass.push(...String(argv[++i]).split(','))
    else if (t === '--expect-status') out.expectStatus.push(...String(argv[++i]).split(','))
    else if (t === '--force') out.force = argv[++i]
    else if (t === '--reason') out.reason = argv[++i]
    else if (t === '--stall-gap') out.stallGap = argv[++i]
    else if (t === '--stub-lint-clean') out.stubLint = true
    else if (t === '--inject') out.inject.push(argv[++i])
    else if (t === '--no-self-compare') out.noSelfCompare = true
    else if (t === '--json') out.json = true
  }
  return out
}

function runCli(args) {
  const t0 = Date.now()
  const res = withRenderLock(() =>
    spawnSync(process.execPath, ['--experimental-strip-types', cli, ...args], {
      cwd: root,
      encoding: 'utf8',
      timeout: 600000,
      env: { ...process.env, NODE_ENV: 'test' }
    })
  )
  const durationMs = Date.now() - t0
  let json = null
  const line = (res.stdout || '')
    .trim()
    .split('\n')
    .find((l) => l.startsWith('{'))
  if (line) {
    try {
      json = JSON.parse(line)
    } catch {
      /* ignore */
    }
  }
  return { exitCode: res.status, durationMs, json, stderr: res.stderr }
}

function statusesByGate(verdicts) {
  const map = new Map()
  for (const v of verdicts) {
    if (!map.has(v.gateId)) map.set(v.gateId, [])
    map.get(v.gateId).push(v.status)
  }
  return map
}

function readJsonFile(outDir, rel) {
  const p = join(root, outDir, rel)
  if (!existsSync(p)) return null
  try {
    return JSON.parse(readFileSync(p, 'utf8'))
  } catch {
    return null
  }
}

function pointerOf(obj, pointer) {
  if (!obj) return undefined
  return pointer
    .split('/')
    .filter(Boolean)
    .reduce((acc, k) => (acc == null ? undefined : acc[k]), obj)
}

function evaluate(spec, result) {
  const diffs = []
  const verdicts = result.json?.verdicts ?? []
  const byGate = statusesByGate(verdicts)
  const expect = spec.expect ?? {}
  for (const [gate, status] of Object.entries(expect)) {
    const got = byGate.get(gate) ?? []
    if (!got.includes(status)) diffs.push(gate + ': expected ' + status + ', observed [' + got.join('|') + ']')
  }
  for (const gate of spec.expectPass ?? []) {
    const got = byGate.get(gate) ?? []
    if (!got.includes('pass') || got.includes('block'))
      diffs.push(gate + ': expected pass (no block), observed [' + got.join('|') + ']')
  }
  for (const [gate, status] of Object.entries(spec.expectStatus ?? {})) {
    const got = byGate.get(gate) ?? []
    if (!got.includes(status)) diffs.push(gate + ': expected status ' + status + ', observed [' + got.join('|') + ']')
  }
  if (spec.expectNoRender) {
    const framesDir = join(root, spec.outDir ?? '', 'frames')
    const n = existsSync(framesDir) ? readdirSync(framesDir).filter((f) => f.startsWith('frame_')).length : 0
    if (n > 0) diffs.push('expectNoRender: ' + n + ' frames were produced (a browser must not have started)')
  }
  if (spec.maxDurationMs && result.durationMs > spec.maxDurationMs) {
    diffs.push('duration ' + result.durationMs + 'ms > budget ' + spec.maxDurationMs + 'ms')
  }
  if (spec.expectExit !== undefined && result.exitCode !== spec.expectExit)
    diffs.push('exit ' + result.exitCode + ' != ' + spec.expectExit)
  for (const gate of spec.expectAbsent ?? []) {
    if ((byGate.get(gate) ?? []).length > 0)
      diffs.push(gate + ': expected absent (stage skipped), observed [' + (byGate.get(gate) ?? []).join('|') + ']')
  }
  for (const j of spec.expectJson ?? []) {
    const doc = readJsonFile(spec.outDir, j.file)
    if (!doc) {
      diffs.push('expectJson: ' + j.file + ' missing')
      continue
    }
    const actual = pointerOf(doc, j.pointer)
    if (JSON.stringify(actual) !== JSON.stringify(j.equals))
      diffs.push(
        'expectJson ' + j.file + '#' + j.pointer + ' = ' + JSON.stringify(actual) + ' != ' + JSON.stringify(j.equals)
      )
  }
  if (spec.assertSingleRender) {
    if (existsSync(join(root, spec.outDir, 'run-b'))) diffs.push('assertSingleRender: run-b/, 第二次渲染不该发生')
  }
  if (spec.expectFingerprintStatus) {
    const fp = join(root, spec.outDir ?? '', 'fingerprint.json')
    if (!existsSync(fp)) diffs.push('fingerprint.json missing')
    else {
      const status = JSON.parse(readFileSync(fp, 'utf8')).status
      if (status !== spec.expectFingerprintStatus)
        diffs.push('fingerprint.status ' + status + ' != ' + spec.expectFingerprintStatus)
    }
  }
  return diffs
}

function buildArgs(spec, cliOverrides) {
  const args = ['full', '--project', spec.project, '--out', spec.outDir, '--json']
  for (const inj of spec.inject ?? []) args.push('--inject', inj)
  for (const f of spec.dropFlags ?? []) args.push('--drop-flag', f)
  const forces = spec.forces ?? (spec.force ? [{ gate: spec.force, reason: spec.reason ?? 'fixture' }] : [])
  for (const f of forces) args.push('--force', f.gate, '--reason', f.reason ?? 'fixture')
  if (spec.stallGap) args.push('--stall-gap', String(spec.stallGap))
  if (spec.stubLint) args.push('--stub-lint-clean')
  if (spec.noSelfCompare) args.push('--no-self-compare')
  void cliOverrides
  return args
}

function loadFixture(name) {
  const p = join(root, 'tests/fixtures/faults', name, 'expectations.json')
  if (!existsSync(p)) throw new Error('no expectations.json for ' + name)
  return JSON.parse(readFileSync(p, 'utf8'))
}

function runFixture(fixtureFile, overrides, onlyCases) {
  const results = []
  // --case 只缩小「本次执行哪几个格」，不改变期望矩阵本身；未知 id 直接失败，
  // 免得拼错 case 名静默跑 0 个格然后「全绿」。
  if (onlyCases && onlyCases.length > 0) {
    const unknown = onlyCases.filter((id) => !fixtureFile.cases.some((c) => c.id === id))
    if (unknown.length > 0) throw new Error('unknown case id(s) for ' + fixtureFile.fixture + ': ' + unknown.join(','))
  }
  const selected =
    onlyCases && onlyCases.length > 0 ? fixtureFile.cases.filter((c) => onlyCases.includes(c.id)) : fixtureFile.cases
  if (selected.length === 0) throw new Error('no case selected for ' + fixtureFile.fixture)
  for (const c of selected) {
    const spec = {
      ...c,
      project: c.project ?? fixtureFile.project,
      outDir: outRoot + '/' + fixtureFile.fixture + '/' + c.id
    }
    if (overrides?.force) {
      spec.force = overrides.force
      spec.reason = overrides.reason
    }
    if (overrides?.stallGap) spec.stallGap = overrides.stallGap
    if (overrides?.stubLint) spec.stubLint = true
    if (overrides?.inject?.length) spec.inject = [...(spec.inject ?? []), ...overrides.inject]
    if (overrides?.expect?.length) spec.expect = Object.fromEntries(overrides.expect.map((g) => [g, 'block']))
    if (overrides?.expectPass?.length) spec.expectPass = overrides.expectPass
    if (overrides?.expectStatus?.length)
      spec.expectStatus = Object.fromEntries(overrides.expectStatus.map((s) => s.split('=')))
    rmSync(join(root, spec.outDir), { recursive: true, force: true })
    const t0 = Date.now()
    let res
    if (spec.reuse) {
      const priorOut = outRoot + '/' + fixtureFile.fixture + '/' + spec.reuse
      const verdictsPath = join(root, priorOut, 'verdicts.json')
      if (!existsSync(verdictsPath))
        throw new Error('reuse target not found: ' + priorOut + '（被复用的 case 必须排在前面）')
      const verdicts = JSON.parse(readFileSync(verdictsPath, 'utf8'))
      // 复用已有产物：只替换断言对象，不重跑 CLI（执行一次、断言多次）
      res = {
        exitCode: null,
        durationMs: 0,
        json: { verdicts: verdicts.map((v) => ({ gateId: v.gateId, ruleId: v.ruleId, status: v.status })) },
        stderr: ''
      }
      spec.outDir = priorOut
      // 把产物软链接到本 case 目录，方便 expectJson / assertSingleRender 复用同一读法
      rmSync(join(root, outRoot + '/' + fixtureFile.fixture + '/' + c.id), { recursive: true, force: true })
      spawnSync('cp', ['-r', join(root, priorOut), join(root, outRoot + '/' + fixtureFile.fixture + '/' + c.id)])
      spec.outDir = outRoot + '/' + fixtureFile.fixture + '/' + c.id
      void verdictsPath
    } else {
      res = runCli(buildArgs(spec))
    }
    const diffs = evaluate(spec, res)
    const record = {
      fixture: fixtureFile.fixture,
      caseId: c.id,
      doc: c.docExpected ?? null,
      knownGaps: c.knownGaps ?? null,
      exitCode: res.exitCode,
      durationMs: res.durationMs,
      ok: diffs.length === 0,
      diffs,
      verdicts: (res.json?.verdicts ?? []).map((v) => ({ gateId: v.gateId, status: v.status, ruleId: v.ruleId }))
    }
    results.push(record)
    console.log(JSON.stringify(record))
    void t0
  }
  return results
}

const args = parseArgs(process.argv.slice(2))
if (args.all && args.case.length > 0) {
  console.error('--case 只能与 --fixture 一起用')
  process.exit(2)
}
let all = []
if (args.all) {
  for (const name of readdirSync(join(root, 'tests/fixtures/faults'))) {
    if (!statSync(join(root, 'tests/fixtures/faults', name)).isDirectory()) continue
    all = all.concat(runFixture(loadFixture(name), null, args.case))
  }
} else if (args.fixture) {
  all = runFixture(
    loadFixture(args.fixture),
    {
      force: args.force,
      reason: args.reason,
      stallGap: args.stallGap,
      stubLint: args.stubLint,
      inject: args.inject,
      expect: args.expect,
      expectPass: args.expectPass,
      expectStatus: args.expectStatus
    },
    args.case
  )
} else {
  console.error('usage: gate-selftest.mjs --fixture <name> [--case <id,...>] | --all')
  process.exit(2)
}
const failed = all.filter((r) => !r.ok)
if (args.json)
  console.log(JSON.stringify({ ok: failed.length === 0, ran: all.length, failed: failed.length, results: all }))
else console.log('SUMMARY ran=' + all.length + ' failed=' + failed.length)
process.exit(failed.length === 0 ? 0 : 1)
