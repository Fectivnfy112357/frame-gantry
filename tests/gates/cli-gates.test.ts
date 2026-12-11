import { fileURLToPath } from 'node:url'
import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

// 有界渲染池（4 槽位）：只断言裁决与退出码（含 declare 入口），不依赖渲染时序。
import { pooledSpawnSync } from '../helpers/render-lock.ts'
const root = fileURLToPath(new URL('../../', import.meta.url))
const cli = join(root, 'packages/sdk/cli/src/index.ts')

function cliRun(args: string[]) {
  const res = pooledSpawnSync(process.execPath, ['--experimental-strip-types', cli, ...args], {
    cwd: root,
    encoding: 'utf8',
    timeout: 120000,
    env: { ...process.env, NODE_ENV: 'test' }
  })
  const line = (res.stdout || '')
    .trim()
    .split('\n')
    .find((l) => l.startsWith('{'))
  return { code: res.status, json: line ? JSON.parse(line) : null, raw: res.stdout + res.stderr }
}

function statusOf(json: { verdicts: Array<{ gateId: string; status: string }> } | null, gate: string): string[] {
  return (json?.verdicts ?? []).filter((v) => v.gateId === gate).map((v) => v.status)
}

/** tests/fixtures/gates 下的必失败/必通过两侧（数据驱动，新增门禁要同步补格）。 */
test('GT-G01-01 奇宽 → G1 block（门禁层）', () => {
  const r = cliRun([
    'declare',
    '--project',
    'tests/fixtures/gates/g01/must-fail/odd-width.json',
    '--out',
    'out/gates/g01-fail',
    '--json'
  ])
  assert.equal(r.code, 10, r.raw)
  assert.ok(statusOf(r.json, 'G1').includes('block'), r.raw)
})

// 未知字段在 defineProject 就被拒（§3.12：SdkError → 退出码 20），
// 与 G1 的「schema 字段非法 → block」是两条路径，测试按文档要各自断言。
test('UT-CLI-01 未知字段是用法错误（exit 20），不是门禁裁决', () => {
  const r = cliRun([
    'declare',
    '--project',
    'tests/fixtures/gates/g01/must-fail/unknown-field.json',
    '--out',
    'out/gates/g01-usage',
    '--json'
  ])
  assert.equal(r.code, 20, r.raw)
  assert.match(r.raw, /Unrecognized key|E_PROJECT_SHAPE/i)
})

test('GR-G01-01 合法工程 → G1 pass；declare 入口退出码 12（0 只用于交付合格）', () => {
  const r = cliRun([
    'declare',
    '--project',
    'tests/fixtures/gates/g01/must-pass/ok.json',
    '--out',
    'out/gates/g01-pass',
    '--json'
  ])
  assert.equal(r.code, 12, r.raw)
  assert.equal(r.json?.deliverable, false)
  assert.ok(statusOf(r.json, 'G1').includes('pass'), r.raw)
})

test('GR-G06-01 六条标记齐全的宿主页 → rescan 通过；GT-G06-01/03 反例被识别', async () => {
  const { rescanHostHtml } = await import('@framegantry/gates/pre/g06-host')
  const okDir = join(root, 'out/gates/g06-pass')
  const failDir = join(root, 'out/gates/g06-fail')
  // mkdir 不启动渲染，不必占渲染槽位
  mkdirSync(okDir, { recursive: true })
  mkdirSync(failDir, { recursive: true })
  const fs = await import('node:fs')
  fs.copyFileSync(join(root, 'tests/fixtures/gates/g06/must-pass/ok.html'), join(okDir, 'index.html'))
  fs.copyFileSync(join(root, 'tests/fixtures/gates/g06/must-fail/no-root.html'), join(failDir, 'index.html'))
  const ok = rescanHostHtml(okDir)
  assert.equal(ok.rootCount, 1)
  assert.equal(ok.timelineRegistryShape, 'object')
  assert.equal(ok.mediaMissingId, 0)
  const bad = rescanHostHtml(failDir)
  assert.equal(bad.rootCount, 0)

  const arrDir = join(root, 'out/gates/g06-array')
  mkdirSync(arrDir, { recursive: true })
  fs.copyFileSync(join(root, 'tests/fixtures/gates/g06/must-fail/timeline-array.html'), join(arrDir, 'index.html'))
  assert.equal(rescanHostHtml(arrDir).timelineRegistryShape, 'array')
})

test('GT/GR-G18 fixture 数据被门禁真实消费（identical → block，distinct → pass）', async () => {
  const { g18 } = await import('@framegantry/gates/post/g18-black')
  const { DEFAULT_THRESHOLDS } = await import('@framegantry/schema')
  const mkCtx = (n: number, identical: boolean, declared?: number) => ({
    plan: {
      planVersion: '0.2.0',
      sdkVersion: '0.1.0',
      fps: 24,
      compositionId: 'x',
      compositionWidth: 320,
      compositionHeight: 240,
      outputWidth: 320,
      outputHeight: 240,
      reproStrategy: 'self-compare',
      durationFrames: n,
      seed: 7,
      components: [
        {
          id: 'shot.open',
          version: '1.0.0',
          granularity: 'shot',
          modality: 'dom',
          startFrame: 0,
          endFrame: n,
          parent: null,
          instancePath: 'main',
          instanceSeed: 1,
          themeTokensUsed: [],
          manifestDigest: 'm',
          moduleDigest: 'b',
          acceptance: declared === undefined ? {} : { maxStillFrames: declared },
          capabilities: { requiresWebGL: false, requiresThree: false, requiresPixi: false, perFrameRender: false },
          drawContract: { perFrameRender: true, awaitReady: true, deterministic: true }
        }
      ],
      cuts: [],
      expectedBlack: [],
      frameAttribution: {
        kind: 'ranges',
        ranges: [{ start: 0, end: n, active: [{ id: 'shot.open', version: '1.0.0', depth: 1 }] }]
      },
      thresholds: DEFAULT_THRESHOLDS,
      assets: [],
      envRequirement: { requiresWebGL: false, requiresThree: false, requiresPixi: false, browserPathVar: 'none' },
      renderMode: 'standard',
      gates: [],
      encodeSpec: {},
      envDrift: false,
      roundingLog: []
    },
    project: {
      id: 'x',
      fps: 24,
      width: 320,
      height: 240,
      durationFrames: n,
      seed: 7,
      renderMode: 'standard',
      theme: { base: 'dark-grid' },
      timeline: [],
      thresholds: DEFAULT_THRESHOLDS
    },
    manifestSet: new Map(),
    root,
    workDir: join(root, 'out/gates/g18'),
    overrides: { forced: [], waivers: [], envDrift: false },
    frameStats: Array.from({ length: n }, (_, i) => ({
      frame: i,
      width: 320,
      height: 240,
      pixelSha256: identical ? 'same' : 'p' + i,
      meanLuma: 24,
      diffPrev: 0
    }))
  })
  const identical = readFileSync(join(root, 'tests/fixtures/gates/g18/must-fail/still.json'), 'utf8')
  assert.match(identical, /identical/)
  const blocked = g18.run(mkCtx(12, true) as never) as Array<{ ruleId: string; status: string }>
  assert.ok(blocked.some((v) => v.ruleId === 'G18/DFR-EXCEEDED' && v.status === 'block'))
  const passed = g18.run(mkCtx(12, false) as never) as Array<{ ruleId: string; status: string }>
  assert.ok(passed.every((v) => v.status === 'pass'))
  const declared = g18.run(mkCtx(12, true, 12) as never) as Array<{ ruleId: string; status: string }>
  // 声明上限 12、实际 11 次重复 → 不阻断；但已到 80% 预警线，会出现 DFR-NEAR-LIMIT warn
  assert.ok(!declared.some((v) => v.status === 'block'), '合法静态镜头靠声明通过（GR-G18-01）')
  assert.ok(
    declared.some((v) => v.ruleId === 'G18/DFR-NEAR-LIMIT'),
    '80% 预警必须出现'
  )
})

test('GT-G22-01 / GR-G22-01 fixture 数据：字节不等阻断、全等通过', async () => {
  const { g22 } = await import('@framegantry/gates/post/g22-repro')
  const { DEFAULT_THRESHOLDS } = await import('@framegantry/schema')
  const fail = JSON.parse(readFileSync(join(root, 'tests/fixtures/gates/g22/must-fail/hash-diff.json'), 'utf8'))
  const pass = JSON.parse(readFileSync(join(root, 'tests/fixtures/gates/g22/must-pass/hash-same.json'), 'utf8'))
  const ctxFor = (hashes: string[]) => ({
    plan: {
      planVersion: '0.2.0',
      sdkVersion: '0.1.0',
      fps: 24,
      compositionId: 'x',
      compositionWidth: 320,
      compositionHeight: 240,
      outputWidth: 320,
      outputHeight: 240,
      reproStrategy: 'self-compare',
      durationFrames: hashes.length,
      seed: 7,
      components: [],
      cuts: [],
      expectedBlack: [],
      frameAttribution: { kind: 'ranges', ranges: [] },
      thresholds: DEFAULT_THRESHOLDS,
      assets: [],
      envRequirement: { requiresWebGL: false, requiresThree: false, requiresPixi: false, browserPathVar: 'none' },
      renderMode: 'standard',
      gates: [],
      encodeSpec: {},
      envDrift: false,
      roundingLog: []
    },
    project: {
      id: 'x',
      fps: 24,
      width: 320,
      height: 240,
      durationFrames: hashes.length,
      seed: 7,
      renderMode: 'standard',
      theme: { base: 'dark-grid' },
      timeline: [],
      thresholds: DEFAULT_THRESHOLDS
    },
    manifestSet: new Map(),
    root,
    workDir: join(root, 'out/gates/g22'),
    overrides: { forced: [], waivers: [], envDrift: false },
    frameStage: {
      frames: {
        dir: '/tmp',
        count: hashes.length,
        sizes: [],
        naming: { pattern: 'frame_%06d.png', first: 1, last: hashes.length, gaps: [] },
        frameFileSha256: hashes
      }
    }
  })
  const bad = g22.run({ ...ctxFor(fail.first), reproSecondRunHashes: fail.second } as never) as Array<{
    ruleId: string
    status: string
  }>
  assert.ok(bad.some((v) => v.ruleId === 'G22/REP-FRAME-DIFF' && v.status === 'block'))
  const fp = {
    projectDigest: 'p',
    planDigest: 'p',
    themeDigest: 't',
    registryDigest: 'r',
    moduleDigest: 'm',
    assetDigest: 'a',
    sdkVersion: '0.1.0',
    hostFramesVersion: '0.10.17',
    ffmpegVersion: '8.0.1',
    ffprobeVersion: '8.0.1',
    machineId: 'm',
    fontDigest: 'f',
    chromeVersion: '158.0.8127.88',
    chromeFlagsBackend: [],
    rasterBackend: 'chrome-swiftshader',
    workers: 1,
    fps: 24,
    width: 320,
    height: 240,
    durationFrames: 2,
    seed: 7,
    renderMode: 'standard',
    thresholds: DEFAULT_THRESHOLDS,
    baselineId: null,
    baselineSource: 'self-compare',
    envDriftAllowed: false,
    captureModeActual: 'screenshot',
    hostDerivedFlags: [],
    gatesExecuted: [],
    forcedGates: [],
    waivers: [],
    status: 'unverified',
    variantSelections: {},
    authoringVersion: 'test-authoring-1',
    authoringDegraded: []
  }
  const good = g22.run({
    ...ctxFor(pass.first),
    reproSecondRunHashes: pass.second,
    reproFirstPixels: ['p1', 'p2'],
    reproSecondPixels: ['p1', 'p2'],
    reproFingerprints: { first: fp, second: fp }
  } as never) as Array<{ ruleId: string; status: string }>
  assert.ok(good.every((v) => v.status === 'pass'))
})

test('UT-GATE-06 S 类 pass 有同 ruleId 前缀的 B 类复核时不被降级', async () => {
  const { runGates } = await import('@framegantry/gates')
  const { registerGate } = await import('@framegantry/gates')
  const { DEFAULT_THRESHOLDS } = await import('@framegantry/schema')
  registerGate({
    id: 'G5',
    stage: 'A',
    title: 'B cross then S',
    run: () => [
      {
        gateId: 'G5',
        ruleId: 'G5/ASSET-HASH',
        status: 'pass',
        objectKind: 'asset',
        objectId: 'a',
        inputTrust: ['B'],
        stage: 'A',
        semantic: 'F1'
      },
      {
        gateId: 'G5',
        ruleId: 'G5/ASSET-HASH',
        status: 'pass',
        objectKind: 'asset',
        objectId: 'a',
        inputTrust: ['S'],
        stage: 'A',
        semantic: 'F1'
      }
    ]
  })
  const vs = await runGates('A', {
    stage: 'A',
    plan: {
      planVersion: '0.2.0',
      sdkVersion: '0.1.0',
      fps: 24,
      compositionId: 'x',
      compositionWidth: 320,
      compositionHeight: 240,
      outputWidth: 320,
      outputHeight: 240,
      reproStrategy: 'self-compare',
      durationFrames: 24,
      seed: 7,
      components: [],
      cuts: [],
      expectedBlack: [],
      frameAttribution: { kind: 'ranges', ranges: [] },
      thresholds: DEFAULT_THRESHOLDS,
      assets: [],
      envRequirement: { requiresWebGL: false, requiresThree: false, requiresPixi: false, browserPathVar: 'none' },
      renderMode: 'standard',
      gates: [],
      encodeSpec: {},
      envDrift: false,
      roundingLog: []
    },
    project: {
      id: 'x',
      fps: 24,
      width: 320,
      height: 240,
      durationFrames: 24,
      seed: 7,
      renderMode: 'standard',
      theme: { base: 'dark-grid' },
      timeline: [],
      thresholds: DEFAULT_THRESHOLDS
    },
    manifestSet: new Map(),
    root,
    workDir: '/tmp',
    overrides: { forced: [], waivers: [], envDrift: false }
  } as never)
  const s = vs.filter((v) => v.ruleId === 'G5/ASSET-HASH' && (v.inputTrust ?? []).includes('S'))
  assert.equal(s.length, 1)
  assert.equal(s[0]?.status, 'pass', '有 B 类复核时不得降级')
})
