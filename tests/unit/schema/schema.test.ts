import test from 'node:test'
import assert from 'node:assert/strict'
import {
  validateProject,
  validateManifest,
  validatePlan,
  GRANULARITIES,
  MANIFEST_FIELDS,
  isCompatible,
  SCHEMA_VERSION,
  PLAN_VERSION,
  MANIFEST_VERSION,
  stableStringify,
  digestOf,
  sortedDigest,
  compareFingerprints,
  NON_PASS_STATUSES,
  WARN_RULE_WHITELIST
} from '@framegantry/schema'
import type { RenderFingerprint } from '@framegantry/schema'

const validProject = {
  id: 'demo-open',
  fps: 24,
  width: 1920,
  height: 1080,
  durationFrames: 240,
  seed: 7,
  theme: { base: 'dark-grid' },
  timeline: [{ id: 'open', component: { id: 'shot.open', version: '1.0.0' }, startFrame: 0, durationFrames: 240 }]
}

test('UT-SCHEMA-01 未知字段被拒绝（strict）', () => {
  const r = validateProject({ ...validProject, notAField: 1 })
  assert.equal(r.ok, false)
  if (!r.ok) assert.match(JSON.stringify(r.errors), /notAField|unrecognized/i)
})

test('UT-SCHEMA-02 §2.3 的手写 sample 通过 schema 校验', () => {
  const r = validateProject(validProject)
  assert.equal(r.ok, true)
})

test('UT-SCHEMA-PROJECT-RECT-01 Project timeline rect 可选且形状严格', () => {
  const item = validProject.timeline[0]!
  const withRect = validateProject({
    ...validProject,
    timeline: [{ ...item, rect: { x: 16, y: 24, w: 320, h: 180 } }]
  })
  assert.equal(withRect.ok, true)
  assert.equal(
    validateProject({ ...validProject, timeline: [{ ...item, rect: { x: 16, y: 24, w: 0, h: 180 } }] }).ok,
    false,
    'w/h must be positive'
  )
  assert.equal(
    validateProject({ ...validProject, timeline: [{ ...item, rect: { x: 16, y: 24, w: 320, h: 180, extra: true } }] })
      .ok,
    false,
    'rect must reject unknown keys'
  )
})

test('UT-SCHEMA-04 granularity 是 8 值封闭枚举', () => {
  assert.equal(GRANULARITIES.length, 8)
  const base = {
    manifestVersion: '1.0.0',
    id: 'shot.open',
    version: '1.0.0',
    granularity: 'shot',
    modality: 'dom',
    inputs: [],
    children: null,
    themeTokens: { consumes: [] },
    assets: [],
    license: { source: 'self', license: 'MIT', redistributable: true },
    timing: {},
    randomness: { usesSeed: false },
    acceptance: {},
    capabilities: { requiresWebGL: false, requiresThree: false, requiresPixi: false, perFrameRender: false },
    drawContract: { perFrameRender: false, awaitReady: false, deterministic: true },
    failureHints: {}
  }
  assert.equal(validateManifest(base).ok, true)
  assert.equal(validateManifest({ ...base, granularity: 'sprite' }).ok, false)
})

test('UT-SCHEMA-05 三个版本号是 semver 且主版本决定兼容', () => {
  for (const v of [SCHEMA_VERSION, PLAN_VERSION, MANIFEST_VERSION]) assert.match(v, /^\d+\.\d+\.\d+$/)
  assert.equal(isCompatible('0.2.0', '0.1.0'), true)
  assert.equal(isCompatible('1.0.0', '0.2.0'), false)
})

test('UT-SCHEMA-06 digest 与序列化顺序无关', () => {
  assert.equal(stableStringify({ b: 1, a: 2 }), stableStringify({ a: 2, b: 1 }))
  assert.equal(digestOf({ b: 1, a: 2 }), digestOf({ a: 2, b: 1 }))
  assert.equal(
    sortedDigest([
      ['a', '1'],
      ['b', '2']
    ]),
    sortedDigest([
      ['b', '2'],
      ['a', '1']
    ])
  )
  assert.notEqual(digestOf({ a: 1 }), digestOf({ a: 2 }))
})

test('UT-SCHEMA-07 expect.kind 是五种判别式，且 notJudged 必须带 reason', () => {
  const mk = (expect: unknown) => ({
    manifestVersion: '1.0.0',
    id: 'r1',
    version: '1.0.0',
    granularity: 'shot',
    modality: 'dom',
    inputs: [],
    children: null,
    themeTokens: { consumes: [] },
    assets: [],
    license: { source: 'self', license: 'MIT', redistributable: true },
    timing: {},
    randomness: { usesSeed: false },
    acceptance: {
      colorDeviation: { sampleRegions: [{ id: 's', frames: 'all', rect: { x: 0, y: 0, width: 8, height: 8 }, expect }] }
    },
    capabilities: { requiresWebGL: false, requiresThree: false, requiresPixi: false, perFrameRender: false },
    drawContract: { perFrameRender: false, awaitReady: false, deterministic: true },
    failureHints: {}
  })
  for (const e of [
    { kind: 'solid', token: 'color.surface' },
    { kind: 'ramp', from: 'color.a', to: 'color.b' },
    { kind: 'palette', tokens: ['color.a'], maxOutOfPalette: 0.02 },
    { kind: 'effect' },
    { kind: 'notJudged', reason: 'grain overlay' }
  ])
    assert.equal(validateManifest(mk(e)).ok, true, JSON.stringify(e))
  assert.equal(validateManifest(mk({ kind: 'solid' })).ok, false, 'solid 缺 token 必须拒绝')
  assert.equal(validateManifest(mk({ kind: 'notJudged' })).ok, false, 'notJudged 缺 reason 必须拒绝')
  assert.equal(validateManifest(mk({ kind: 'unknown' })).ok, false)
})

test('UT-SCHEMA-08 不可通过状态集合与 warn 白名单是封闭枚举', () => {
  assert.deepEqual([...NON_PASS_STATUSES].sort(), ['needs-evidence', 'needs-threshold', 'not-implemented'])
  for (const [ruleId, why] of Object.entries(WARN_RULE_WHITELIST)) {
    assert.match(ruleId, /^G\d+\/[A-Z0-9-]+$/)
    assert.ok(why.length > 0, '白名单项必须写为什么不影响承诺边界')
  }
})

test('UT-SCHEMA-09 ComponentManifest 恰好 18 个字段（16 必填 + layout/slots 可选）', () => {
  assert.equal(MANIFEST_FIELDS.length, 18)
  assert.equal(new Set(MANIFEST_FIELDS).size, 18)
})

test('UT-SCHEMA-11 GR-G11-02 fingerprint 比较返回 C1/C3，envDrift 一律 C3', () => {
  const fp = (over: Partial<RenderFingerprint> = {}): RenderFingerprint => ({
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
    chromeVersion: '152.0.7977.82',
    chromeFlagsBackend: ['--use-gl=angle'],
    rasterBackend: 'chrome-swiftshader',
    workers: 1,
    fps: 24,
    width: 1920,
    height: 1080,
    durationFrames: 240,
    seed: 7,
    renderMode: 'standard',
    thresholds: {} as RenderFingerprint['thresholds'],
    baselineId: null,
    baselineSource: 'self-compare',
    envDriftAllowed: false,
    captureModeActual: 'screenshot',
    hostDerivedFlags: [],
    gatesExecuted: [],
    forcedGates: [],
    waivers: [],
    status: 'qualified',
    supersample: false,
    segmentParallelism: 1,
    variantSelections: {},
    authoringVersion: '0.2.0',
    authoringDegraded: [],
    ...over
  })
  // B11 的两位是「只记录不比较」，PL3 之前恒 false / 恒 1：它们不得改变 C1 判定
  assert.equal(compareFingerprints(fp(), fp({ supersample: true })).mode, 'C1')
  assert.equal(compareFingerprints(fp(), fp({ segmentParallelism: 4 })).mode, 'C1')
  assert.equal(compareFingerprints(fp(), fp()).mode, 'C1')
  assert.equal(compareFingerprints(fp(), fp({ workers: 2 })).mode, 'C3')
  assert.equal(compareFingerprints(fp(), fp({ envDriftAllowed: true })).mode, 'C3')
  // 只记录不比较的字段不得影响结论
  assert.equal(compareFingerprints(fp(), fp({ hostDerivedFlags: ['--force-gpu-mem-available-mb=1'] })).mode, 'C1')
  assert.equal(compareFingerprints(fp(), fp({ gatesExecuted: ['G1'] })).mode, 'C1')
})

test('UT-SCHEMA-13 plan 的尺寸/策略字段可被 schema 校验（v0.2 新增字段）', () => {
  const plan = {
    planVersion: PLAN_VERSION,
    sdkVersion: '0.1.0',
    fps: 24,
    compositionId: 'demo-open',
    compositionWidth: 1920,
    compositionHeight: 1080,
    outputWidth: 1920,
    outputHeight: 1080,
    reproStrategy: 'self-compare',
    durationFrames: 240,
    seed: 7,
    components: [],
    cuts: [],
    expectedBlack: [],
    frameAttribution: { kind: 'ranges', ranges: [{ start: 0, end: 240, active: [] }] },
    thresholds: {},
    assets: [],
    envRequirement: { requiresWebGL: false, requiresThree: false, requiresPixi: false, browserPathVar: 'none' },
    renderMode: 'standard',
    gates: [],
    encodeSpec: {},
    envDrift: false,
    roundingLog: []
  }
  assert.equal(validatePlan(plan).ok, true)
  assert.equal(validatePlan({ ...plan, reproStrategy: 'auto' }).ok, false)
})
