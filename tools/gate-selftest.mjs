#!/usr/bin/env node
// 门禁自测框架（§4.6）：只走 CLI 全链路，不直接调门禁函数。
// 期望矩阵是数据（fixtures/faults/<name>/expectations.json），缺格即失败。
import { readFileSync, existsSync, readdirSync, statSync, rmSync, mkdirSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { spawnSync } from 'node:child_process'

const root = resolve(new URL('..', import.meta.url).pathname)
const cli = join(root, 'packages/cli/src/index.ts')

// 与 tests/helpers/render-lock.ts 同一把跨进程锁：自测若与其它渲染并发（例如刚跑完 test:gates
// 还有 Chrome 子进程在收尾），会争用同一批资源导致偶发失败。串行化换取确定性。
const lockDir = join(root, 'out', '.render-lock')
function sleepSync(ms) {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms)
}
function withRenderLock(fn) {
  mkdirSync(join(root, 'out'), { recursive: true })
  const deadline = Date.now() + 20 * 60 * 1000
  for (;;) {
    try {
      mkdirSync(lockDir, { recursive: false })
      break
    } catch (err) {
      if (err.code !== 'EEXIST') throw err
      try {
        if (statSync(lockDir).mtimeMs < Date.now() - 20 * 60 * 1000) {
          rmSync(lockDir, { recursive: true, force: true })
          continue
        }
      } catch {
        /* 刚释放 */
      }
      if (Date.now() > deadline) throw new Error('E_RENDER_LOCK_TIMEOUT', { cause: err })
      sleepSync(200)
    }
  }
  try {
    return fn()
  } finally {
    rmSync(lockDir, { recursive: true, force: true })
  }
}

function parseArgs(argv) {
  const out = {
    fixture: null,
    all: false,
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
  const p = join(root, 'fixtures/faults', name, 'expectations.json')
  if (!existsSync(p)) throw new Error('no expectations.json for ' + name)
  return JSON.parse(readFileSync(p, 'utf8'))
}

function runFixture(fixtureFile, overrides) {
  const results = []
  for (const c of fixtureFile.cases) {
    const spec = {
      ...c,
      project: c.project ?? fixtureFile.project,
      outDir: 'out/selftest/' + fixtureFile.fixture + '/' + c.id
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
      const priorOut = 'out/selftest/' + fixtureFile.fixture + '/' + spec.reuse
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
      rmSync(join(root, 'out/selftest/' + fixtureFile.fixture + '/' + c.id), { recursive: true, force: true })
      spawnSync('cp', ['-r', join(root, priorOut), join(root, 'out/selftest/' + fixtureFile.fixture + '/' + c.id)])
      spec.outDir = 'out/selftest/' + fixtureFile.fixture + '/' + c.id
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
let all = []
if (args.all) {
  for (const name of readdirSync(join(root, 'fixtures/faults'))) {
    if (!statSync(join(root, 'fixtures/faults', name)).isDirectory()) continue
    all = all.concat(runFixture(loadFixture(name), null))
  }
} else if (args.fixture) {
  all = runFixture(loadFixture(args.fixture), {
    force: args.force,
    reason: args.reason,
    stallGap: args.stallGap,
    stubLint: args.stubLint,
    inject: args.inject,
    expect: args.expect,
    expectPass: args.expectPass,
    expectStatus: args.expectStatus
  })
} else {
  console.error('usage: gate-selftest.mjs --fixture <name> | --all')
  process.exit(2)
}
const failed = all.filter((r) => !r.ok)
if (args.json)
  console.log(JSON.stringify({ ok: failed.length === 0, ran: all.length, failed: failed.length, results: all }))
else console.log('SUMMARY ran=' + all.length + ' failed=' + failed.length)
process.exit(failed.length === 0 ? 0 : 1)
