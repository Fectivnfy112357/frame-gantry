import test from 'node:test'
import assert from 'node:assert/strict'
import { g22 } from '@framegantry/gates/post/g22-repro'
import { DEFAULT_THRESHOLDS, compareFingerprints } from '@framegantry/schema'

const fp = (over: any = {}) => ({
  projectDigest: 'p',
  planDigest: 'pl',
  themeDigest: 't',
  registryDigest: 'r',
  moduleDigest: 'm',
  assetDigest: 'a',
  sdkVersion: '0.1.0',
  hostFramesVersion: '0.10.17',
  ffmpegVersion: '8.0.1',
  ffprobeVersion: '8.0.1',
  machineId: 'mid',
  fontDigest: 'f',
  chromeVersion: '158.0.8127.88',
  chromeFlagsBackend: ['--use-gl=angle'],
  rasterBackend: 'chrome-swiftshader',
  workers: 1,
  fps: 24,
  width: 8,
  height: 8,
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
  supersample: false,
  segmentParallelism: 1,
  // V/T 集合（P4 批三）：缺项会被判 C3，所以工厂里必须给真实值
  variantSelections: {},
  authoringVersion: '0.2.0',
  authoringDegraded: [],
  ...over
})
const plan = (over: any = {}) => ({
  planVersion: '0.2.0',
  sdkVersion: '0.1.0',
  fps: 24,
  compositionId: 'x',
  compositionWidth: 8,
  compositionHeight: 8,
  outputWidth: 8,
  outputHeight: 8,
  reproStrategy: 'self-compare',
  durationFrames: 2,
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
  roundingLog: [],
  ...over
})
const ctx = (over: any = {}) =>
  ({
    stage: 'P',
    plan: plan(),
    project: { id: 'x', thresholds: DEFAULT_THRESHOLDS },
    manifestSet: new Map(),
    root: '/tmp',
    workDir: '/tmp',
    overrides: { forced: [], waivers: [], envDrift: false },
    frameStage: {
      frames: {
        dir: '/tmp',
        count: 2,
        sizes: [],
        naming: { pattern: 'frame_%06d.png', first: 1, last: 2, gaps: [] },
        frameFileSha256: ['a', 'b']
      }
    },
    ...over
  }) as never
const run = (over: any = {}) => g22.run(ctx(over)) as Array<{ ruleId: string; status: string; limit?: string }>
const has = (vs: Array<{ ruleId: string; status: string }>, rule: string, status: string) =>
  vs.some((v) => v.ruleId === rule && v.status === status)

test('GT-G22-01 文件字节不同且像素不同 → REP-FRAME-DIFF block', () => {
  const vs = run({
    reproSecondRunHashes: ['a', 'c'],
    reproFirstPixels: ['p1', 'p2'],
    reproSecondPixels: ['p1', 'pX'],
    reproFingerprints: { first: fp(), second: fp() }
  })
  assert.ok(has(vs, 'G22/REP-FRAME-DIFF', 'block'), JSON.stringify(vs))
})

test('GT-G22-02 像素相同但文件字节不同 → REP-FILE-NONDETERMINISM block（不是 C3 统计）', () => {
  const vs = run({
    reproSecondRunHashes: ['a', 'c'],
    reproFirstPixels: ['p1', 'p2'],
    reproSecondPixels: ['p1', 'p2'],
    reproFingerprints: { first: fp(), second: fp() }
  })
  assert.ok(has(vs, 'G22/REP-FILE-NONDETERMINISM', 'block'), JSON.stringify(vs))
})

test('GN-G22-03 两次指纹 C3（条件不同）→ needs-evidence 且不下结论', () => {
  const vs = run({ reproSecondRunHashes: ['a', 'b'], reproFingerprints: { first: fp(), second: fp({ workers: 2 }) } })
  assert.ok(has(vs, 'G22/REP-C3-CONDITIONS', 'needs-evidence'), JSON.stringify(vs))
  assert.ok(!vs.some((v) => v.status === 'pass'), '条件不同时不得判 pass')
})

test('GR-G22-02 指纹 C1 且文件字节全等 → pass', () => {
  const vs = run({ reproSecondRunHashes: ['a', 'b'], reproFingerprints: { first: fp(), second: fp() } })
  assert.ok(
    vs.every((v) => v.status === 'pass'),
    JSON.stringify(vs)
  )
})

test('GT-G22-03 baseline 指纹不是 C1 → REP-BASELINE-INVALID block', () => {
  const vs = run({
    baseline: { id: 'b1', fingerprint: fp({ chromeVersion: '152.0.7977.82' }), frameFileSha256: ['a', 'b'] },
    reproFingerprints: { first: fp(), second: fp() }
  })
  assert.ok(has(vs, 'G22/REP-BASELINE-INVALID', 'block'), JSON.stringify(vs))
})

test('GT-G22-04 baseline 合法但帧不同 → REP-BASELINE-DIFF block；全等 → pass', () => {
  const bad = run({
    baseline: { id: 'b1', fingerprint: fp(), frameFileSha256: ['a', 'z'] },
    reproFingerprints: { first: fp(), second: fp() }
  })
  assert.ok(has(bad, 'G22/REP-BASELINE-DIFF', 'block'), JSON.stringify(bad))
  const good = run({
    baseline: { id: 'b1', fingerprint: fp(), frameFileSha256: ['a', 'b'] },
    reproFingerprints: { first: fp(), second: fp() }
  })
  assert.ok(
    good.every((v) => v.status === 'pass'),
    JSON.stringify(good)
  )
})

test('GN-G22-05 registered-baseline 但没有 baseline 记录 → needs-evidence（不得假装通过）', () => {
  const vs = run({ plan: plan({ reproStrategy: 'registered-baseline' }) })
  assert.deepEqual(
    vs.map((v) => v.status),
    ['needs-evidence']
  )
  assert.equal(vs[0]?.ruleId, 'G22/REP-BASELINE-MISSING')
})

test('GN-G22-06 关闭自比对 → needs-evidence', () => {
  const vs = run({ reproSecondRunHashes: [] })
  assert.deepEqual(
    vs.map((v) => v.status),
    ['needs-evidence']
  )
})

test('compareFingerprints 仍返回三值（C1/C3；C2 仅显式请求）', () => {
  assert.equal(compareFingerprints(fp(), fp()).mode, 'C1')
  assert.equal(compareFingerprints(fp(), fp({ hostDerivedFlags: ['x'] })).mode, 'C1')
  assert.equal(compareFingerprints(fp(), fp({ seed: 8 })).mode, 'C3')
})
