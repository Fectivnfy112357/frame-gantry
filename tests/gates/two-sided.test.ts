import { auditPublication } from '@framegantry/sdk'
import { applyFailureHint } from '@framegantry/gates'
import { DENY_LOG_PATTERNS, scanLogPatterns } from '@framegantry/runtime'
import { parseRenderMeta } from '../../packages/engine/runtime/src/meta.ts'
import { sampleRuns, samplePublish } from '../helpers/contract-runs.ts'
import { spawnHyperframes, renderFrames } from '@framegantry/runtime'
import { RefuseError } from '@framegantry/schema'
import { fileURLToPath } from 'node:url'
import test from 'node:test'
import assert from 'node:assert/strict'
import { chmodSync, statfsSync, readFileSync, readdirSync, existsSync, mkdirSync, writeFileSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { createHash } from 'node:crypto'
import { DEFAULT_THRESHOLDS, PLAN_VERSION, SDK_VERSION, manifestKey } from '@framegantry/schema'
import type { RenderPlan, GateVerdict, ComponentManifest } from '@framegantry/schema'
import type { GateContext } from '@framegantry/gates'
import { projectSchemaGate } from '../../packages/engine/gates/src/pre/project-schema.ts'
import { hostStructureGate } from '@framegantry/gates/pre/host-structure'
import { toolchainVersionsGate } from '../../packages/engine/gates/src/pre/toolchain-versions.ts'
import { slotValuesGate } from '@framegantry/gates/pre/slot-values'
import { themeContractGate } from '@framegantry/gates/pre/theme-contract'
import { componentIntegrityGate } from '@framegantry/gates/pre/component-integrity'
import { assetIntegrityGate } from '@framegantry/gates/pre/asset-integrity'
import { hostLintGate } from '@framegantry/gates/pre/host-lint'
import { referenceClosureGate } from '@framegantry/gates/pre/reference-closure'
import { resourceBudgetGate } from '@framegantry/gates/pre/resource-budget'
import { captureArgumentsGate } from '@framegantry/gates/pre/capture-arguments'
import { resourceReadinessGate } from '@framegantry/gates/probe/resource-readiness'
import { renderLogGate } from '@framegantry/gates/mid/render-log'
import { frameIntegrityGate } from '@framegantry/gates/mid/frame-integrity'
import { renderProgressGate } from '@framegantry/gates/mid/render-progress'
import { sceneCutsGate } from '@framegantry/gates/post/scene-cuts'
import { regionColorsGate } from '@framegantry/gates/post/region-colors'
import { deliveryEvidenceGate } from '@framegantry/gates/publish/delivery-evidence'
import { mediaIntegrityGate } from '@framegantry/gates/post/media-integrity'
import { audioQualityGate } from '@framegantry/gates/post/audio-quality'
import { failureAttributionGate } from '@framegantry/gates/post/failure-attribution'
import { themeUsageGate } from '@framegantry/gates/mid/theme-usage'
import { componentPublicationGate } from '@framegantry/gates/publish/component-publication'
import { themeIsolationGate } from '@framegantry/gates/publish/theme-isolation'
import { contractVersionGate } from '@framegantry/gates/publish/contract-version'
import { dependencyRegressionGate } from '@framegantry/gates/publish/dependency-regression'
import { buildRegistryIndex } from '@framegantry/registry'

const root = fileURLToPath(new URL('../../', import.meta.url))
const fx = (p: string) => JSON.parse(readFileSync(join(root, 'tests/fixtures/gates', p), 'utf8'))
const sha = (s: string) => createHash('sha256').update(s).digest('hex')

const plan = (over: Record<string, unknown> = {}): RenderPlan =>
  ({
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
    roundingLog: [],
    ...over
  }) as unknown as RenderPlan

const base = (over: Record<string, unknown> = {}): GateContext =>
  ({
    stage: 'A',
    plan: plan(),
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
    workDir: join(root, 'out/gates/two-sided'),
    overrides: { forced: [], waivers: [], envDrift: false },
    ...over
  }) as unknown as GateContext

const statuses = (vs: GateVerdict[]) => vs.map((v) => v.status)
const blocked = (vs: GateVerdict[]) => statuses(vs).includes('block')
const clean = (vs: GateVerdict[]) => !blocked(vs)

function workDirWithSeed(name: string, html?: string, files: Record<string, string> = {}): string {
  const dir = join(root, 'out/gates/two-sided', name)
  rmSync(dir, { recursive: true, force: true })
  mkdirSync(dir, { recursive: true })
  if (html) writeFileSync(join(dir, 'index.html'), html)
  for (const [f, c] of Object.entries(files)) {
    mkdirSync(join(dir, f, '..'), { recursive: true })
    writeFileSync(join(dir, f), c)
  }
  return dir
}

const manifestOf = (over: Partial<ComponentManifest> = {}): ComponentManifest =>
  ({
    manifestVersion: '1.2.0',
    id: 'shot.x',
    version: '1.0.0',
    granularity: 'shot',
    modality: 'dom',
    inputs: [],
    children: null,
    themeTokens: { consumes: ['color.surface'] },
    assets: [],
    license: { source: 'self', license: 'MIT', redistributable: true },
    timing: {},
    randomness: { usesSeed: false },
    acceptance: {},
    capabilities: { requiresWebGL: false, requiresThree: false, requiresPixi: false, perFrameRender: false },
    drawContract: { perFrameRender: false, awaitReady: true, deterministic: true },
    failureHints: {},
    ...over
  }) as ComponentManifest

// ────────────────────────── 必失败侧 ──────────────────────────

test('GT-G02-01 超长槽位 → block（tests/fixtures/gates/slot-values/must-fail）', () => {
  const f = fx('slot-values/must-fail/overlong.json')
  const m = manifestOf({ inputs: f.inputs })
  const vs = slotValuesGate.run(
    base({
      plan: plan({ components: [{ id: 'shot.x', version: '1.0.0', instancePath: 'a' }] }),
      manifestSet: new Map([[manifestKey('shot.x', '1.0.0'), m]]),
      slotsByPath: { a: f.slots }
    })
  ) as GateVerdict[]
  assert.ok(blocked(vs))
})
test('GR-G02-01 合法槽位 → pass', () => {
  const f = fx('slot-values/must-pass/ok.json')
  const m = manifestOf({ inputs: f.inputs })
  const vs = slotValuesGate.run(
    base({
      plan: plan({ components: [{ id: 'shot.x', version: '1.0.0', instancePath: 'a' }] }),
      manifestSet: new Map([[manifestKey('shot.x', '1.0.0'), m]]),
      slotsByPath: { a: f.slots }
    })
  ) as GateVerdict[]
  assert.ok(clean(vs))
})

test('GT-G03-03 override 新增 token → block（tests/fixtures/gates/theme-contract/must-fail）', () => {
  const f = fx('theme-contract/must-fail/new-token.json')
  const vs = themeContractGate.run(
    base({ project: { ...base().project, theme: { base: f.themeId, overrides: f.overrides } } })
  ) as GateVerdict[]
  assert.ok(blocked(vs))
})
test('GR-G03-01 合法 override + consumes → pass', () => {
  const f = fx('theme-contract/must-pass/ok.json')
  const m = manifestOf({ themeTokens: { consumes: f.consumes } })
  const vs = themeContractGate.run(
    base({
      project: { ...base().project, theme: { base: f.themeId, overrides: f.overrides } },
      plan: plan({ components: [{ id: 'shot.x', version: '1.0.0' }] }),
      manifestSet: new Map([[manifestKey('shot.x', '1.0.0'), m]])
    })
  ) as GateVerdict[]
  assert.ok(clean(vs))
})

test('GT-G04-02 子区间越界 → block（tests/fixtures/gates/component-integrity/must-fail）', () => {
  const f = fx('component-integrity/must-fail/child-outside-parent.json')
  const m = manifestOf({ children: { allowedGranularity: ['shot'] } })
  const set = new Map([['shot.x@1.0.0', m]])
  const vs = componentIntegrityGate.run(
    base({ plan: plan({ components: f.components }), manifestSet: set })
  ) as GateVerdict[]
  assert.ok(blocked(vs))
})
test('GT-G04-09 解析后的实例数超过项目上限', () => {
  const c = fx('component-integrity/must-pass/ok.json').components[0]
  const vs = componentIntegrityGate.run(
    base({
      plan: plan({ components: [c, { ...c, instancePath: 'b' }] }),
      quality: { maxInstances: 1 },
      manifestSet: new Map([['shot.x@1.0.0', manifestOf()]])
    })
  ) as GateVerdict[]
  assert.ok(vs.some((v) => v.ruleId === 'G4/COMP-BUDGET' && v.status === 'block'))
})
test('GT-G04-LOAD 浏览器执行字节与落盘不一致及缺证据', () => {
  const hash = (s: string) => createHash('sha256').update(s).digest('hex')
  const body = fx('component-integrity/must-pass/module.json').body
  const c = { ...fx('component-integrity/must-pass/ok.json').components[0], moduleDigest: hash(body) }
  const workDir = workDirWithSeed('loaded', undefined, { 'x.js': body })
  const run = (src: string[]) =>
    componentIntegrityGate.run(
      base({
        workDir,
        plan: plan({ components: [c] }),
        manifestSet: new Map([['shot.x@1.0.0', manifestOf()]]),
        artifact: { componentClosure: [{ ...c, bundleFile: 'x.js' }] },
        loadedModules: src.map((s) => ({ src: './x.js', digest: hash(s) }))
      })
    ) as GateVerdict[]
  assert.ok(clean(run([body])))
  assert.ok(run([]).some((v) => v.status === 'needs-evidence'))
  assert.ok(
    run([body, fx('component-integrity/must-fail/module.json').body]).some(
      (v) => v.ruleId === 'G4/COMP-DIGEST-MISMATCH' && v.status === 'block'
    )
  )
})
test('GR-G04-01 合法单实例 → pass', () => {
  const f = fx('component-integrity/must-pass/ok.json')
  const vs = componentIntegrityGate.run(
    base({ ...loadedPlan(f.components), manifestSet: new Map([['shot.x@1.0.0', manifestOf()]]) })
  ) as GateVerdict[]
  assert.ok(clean(vs))
})

test('GT-G05-02 资产 sha 不符 → block（tests/fixtures/gates/asset-integrity/must-fail）', () => {
  const f = fx('asset-integrity/must-fail/bad-hash.json')
  const dir = workDirWithSeed('assetIntegrityGate-fail', undefined, { 'asset.txt': f.content })
  const m = manifestOf({ assets: [f.declared] })
  const vs = assetIntegrityGate.run(
    base({
      plan: plan({ components: [{ id: 'shot.x', version: '1.0.0' }] }),
      manifestSet: new Map([['shot.x@1.0.0', m]]),
      componentDirs: { 'shot.x': dir }
    })
  ) as GateVerdict[]
  assert.ok(blocked(vs))
})
test('GR-G05-01 资产 sha 与字节一致 → pass', () => {
  const f = fx('asset-integrity/must-pass/ok.json')
  const dir = workDirWithSeed('assetIntegrityGate-pass', undefined, { 'asset.txt': f.content })
  const m = manifestOf({ assets: [{ ...f.declared, sha256: sha(f.content) }] })
  const vs = assetIntegrityGate.run(
    base({
      plan: plan({ components: [{ id: 'shot.x', version: '1.0.0' }] }),
      manifestSet: new Map([['shot.x@1.0.0', m]]),
      componentDirs: { 'shot.x': dir }
    })
  ) as GateVerdict[]
  assert.ok(clean(vs))
})

test('GT-G07-01 lint error（audio 缺 id/data-start）→ block（tests/fixtures/gates/host-lint/must-fail）', () => {
  const f = fx('host-lint/must-fail/page.html')
  const dir = workDirWithSeed('hostLintGate-fail', f.html, { 'a.wav': 'x' })
  const vs = hostLintGate.run(base({ workDir: dir })) as GateVerdict[]
  assert.ok(blocked(vs))
})
test('GR-G07-01 干净页面 → pass', () => {
  const f = fx('host-lint/must-pass/page.html')
  const dir = workDirWithSeed('hostLintGate-pass', f.html, { 'a.wav': 'x' })
  const vs = hostLintGate.run(base({ workDir: dir })) as GateVerdict[]
  assert.ok(clean(vs), JSON.stringify(vs))
})

test('GT-G08-06 字体 checkOk=false → block（tests/fixtures/gates/resource-readiness/must-fail）', () => {
  const f = fx('resource-readiness/must-fail/font-fallback.json')
  const vs = resourceReadinessGate.run(
    base({ probe: { capturedAt: 'x', chromeVersion: '158.0.8127.88', ...f } })
  ) as GateVerdict[]
  assert.ok(blocked(vs))
})
test('GR-G08-01 全部就绪 → pass', () => {
  const f = fx('resource-readiness/must-pass/ok.json')
  const vs = resourceReadinessGate.run(
    base({ probe: { capturedAt: 'x', chromeVersion: '158.0.8127.88', ...f } })
  ) as GateVerdict[]
  assert.ok(clean(vs))
})

test('GT-G09-03 未声明引用 → block（tests/fixtures/gates/reference-closure/must-fail）', () => {
  const f = fx('reference-closure/must-fail/undeclared.html')
  const dir = workDirWithSeed('reference-closure-fail', f.html)
  const vs = referenceClosureGate.run(base({ workDir: dir, plan: plan({ assets: [] }) })) as GateVerdict[]
  assert.ok(blocked(vs))
})
test('GR-G09-01 仅宿主注入引用 → pass', () => {
  const f = fx('reference-closure/must-pass/host-injected.html')
  const dir = workDirWithSeed('reference-closure-pass', f.html)
  const vs = referenceClosureGate.run(base({ workDir: dir, plan: plan({ assets: [] }) })) as GateVerdict[]
  assert.ok(clean(vs), JSON.stringify(vs))
})

test('GT-G10-01 像素预算超限 → block（tests/fixtures/gates/resource-budget/must-fail）', () => {
  const f = fx('resource-budget/must-fail/pixels.json')
  const vs = resourceBudgetGate.run(
    base({
      plan: plan({
        durationFrames: f.durationFrames,
        compositionWidth: f.width,
        compositionHeight: f.height,
        outputWidth: f.width,
        outputHeight: f.height
      })
    })
  ) as GateVerdict[]
  assert.ok(blocked(vs))
})
test('GR-G10-01 正常规模 → pass', () => {
  const f = fx('resource-budget/must-pass/ok.json')
  const vs = resourceBudgetGate.run(
    base({
      plan: plan({
        durationFrames: f.durationFrames,
        compositionWidth: f.width,
        compositionHeight: f.height,
        outputWidth: f.width,
        outputHeight: f.height
      })
    })
  ) as GateVerdict[]
  assert.ok(clean(vs), JSON.stringify(vs))
})

test('GT-G11-10 缺 --debug → block（tests/fixtures/gates/render-environment/must-fail）', () => {
  const f = fx('render-environment/must-fail/missing-debug.json')
  const vs = captureArgumentsGate.run(base({ stage: 'B', argv: f.argv })) as GateVerdict[]
  assert.ok(blocked(vs))
})
test('GR-G11-01 必需开关齐全 → pass', () => {
  const f = fx('render-environment/must-pass/ok.json')
  const vs = captureArgumentsGate.run(base({ stage: 'B', argv: f.argv })) as GateVerdict[]
  assert.ok(clean(vs))
})

test('GT-G12-01 exit 1 → block（tests/fixtures/gates/render-log/must-fail）', () => {
  const f = fx('render-log/must-fail/exit-1.json')
  const vs = renderLogGate.run(
    base({
      stage: 'M',
      frameStage: {
        exitCode: f.exitCode,
        signal: f.signal,
        killed: null,
        renderLog: { path: '/tmp/l', patterns: [] },
        frames: { dir: '/tmp', count: 0, sizes: [], naming: {} },
        renderEnv: {},
        metaEvents: f.meta
      }
    })
  ) as GateVerdict[]
  assert.ok(blocked(vs))
})
test('GR-G12-02 exit 0 且 trace 干净 → pass', () => {
  const f = fx('render-log/must-pass/ok.json')
  const vs = renderLogGate.run(
    base({
      stage: 'M',
      frameStage: {
        exitCode: f.exitCode,
        signal: f.signal,
        killed: null,
        renderLog: { path: '/tmp/l', patterns: [] },
        frames: { dir: '/tmp', count: 1, sizes: [], naming: {} },
        renderEnv: {},
        metaEvents: f.meta
      }
    })
  ) as GateVerdict[]
  assert.ok(clean(vs), JSON.stringify(vs))
})

test('GT-G14-01 帧数不足 → block（tests/fixtures/gates/frame-integrity/must-fail）', () => {
  const f = fx('frame-integrity/must-fail/short.json')
  const frames = {
    dir: '/tmp',
    count: f.frames,
    sizes: [],
    naming: { pattern: 'frame_%06d.png', first: 1, last: f.frames, gaps: [] }
  }
  const vs = frameIntegrityGate.run(
    base({
      stage: 'M',
      plan: plan({ durationFrames: f.durationFrames, outputWidth: f.width, outputHeight: f.height }),
      frameStage: { frames, renderLog: { path: '/tmp/l', patterns: [] }, exitCode: 0, signal: null, killed: null }
    })
  ) as GateVerdict[]
  assert.ok(blocked(vs))
})
test('GR-G14-01 帧数与尺寸正确 → pass', () => {
  const f = fx('frame-integrity/must-pass/ok.json')
  const frames = {
    dir: '/tmp',
    count: f.frames,
    sizes: [{ frame: 1, width: f.width, height: f.height }],
    naming: { pattern: 'frame_%06d.png', first: 1, last: f.frames, gaps: [] }
  }
  const vs = frameIntegrityGate.run(
    base({
      stage: 'M',
      plan: plan({ durationFrames: f.durationFrames, outputWidth: f.width, outputHeight: f.height }),
      frameStage: { frames, renderLog: { path: '/tmp/l', patterns: [] }, exitCode: 0, signal: null, killed: null }
    })
  ) as GateVerdict[]
  assert.ok(clean(vs), JSON.stringify(vs))
})

test('GT-G15-01 看门狗确认停滞 → block（tests/fixtures/gates/render-progress/must-fail）', () => {
  const f = fx('render-progress/must-fail/stall.json')
  const vs = renderProgressGate.run(
    base({
      stage: 'M',
      frameStage: {
        frames: { count: 3 },
        killed: 'stall',
        renderLog: { path: '/tmp/l' },
        timingObserved: {
          source: 'mtime',
          granularityNs: 1,
          intervalsMs: f.intervalsMs,
          maxGapMs: Math.max(...f.intervalsMs),
          totalMs: 50020
        }
      }
    })
  ) as GateVerdict[]
  assert.ok(blocked(vs))
})
test('落盘长间隔有持续监控且正常结束时通过，缺失监控记录时不能断言停滞', () => {
  for (const progressObserved of [true, false]) {
    const vs = renderProgressGate.run(
      base({
        stage: 'M',
        frameStage: {
          progressObserved,
          killed: null,
          stallGap: { ms: 45000 },
          durationMs: 46000,
          totalTimeoutMs: 100000,
          renderLog: { path: 'out/log' },
          timingObserved: { intervalsMs: [46000], maxGapMs: 46000, totalMs: 46000, granularityNs: 1 }
        }
      })
    ) as GateVerdict[]
    assert.deepEqual(
      vs.map((v) => v.status),
      [progressObserved ? 'pass' : 'needs-evidence']
    )
  }
})
test('GR-G15-01 正常间隔 → pass', () => {
  const f = fx('render-progress/must-pass/ok.json')
  const vs = renderProgressGate.run(
    base({
      stage: 'M',
      frameStage: {
        frames: { count: 4 },
        killed: null,
        renderLog: { path: '/tmp/l' },
        timingObserved: {
          source: 'mtime',
          granularityNs: 1,
          intervalsMs: f.intervalsMs,
          maxGapMs: Math.max(...f.intervalsMs),
          totalMs: 120
        }
      }
    })
  ) as GateVerdict[]
  assert.ok(clean(vs), JSON.stringify(vs))
})

test('GT-G19-01 声明了切点但没观测到 → block（tests/fixtures/gates/scene-cuts/must-fail）', () => {
  const f = fx('scene-cuts/must-fail/missing-cut.json')
  const stats = Array.from({ length: f.durationFrames }, (_, i) => ({
    frame: i,
    width: 8,
    height: 8,
    pixelSha256: 'p' + i,
    meanLuma: 20,
    diffPrev: f.diffAt.includes(i) ? 0.4 : 0.01
  }))
  const vs = sceneCutsGate.run(
    base({ stage: 'P', plan: plan({ durationFrames: f.durationFrames, cuts: f.cuts }), frameStats: stats })
  ) as GateVerdict[]
  assert.ok(blocked(vs))
})
test('GR-G19-01 切点与声明一致 → pass', () => {
  const f = fx('scene-cuts/must-pass/ok.json')
  const stats = Array.from({ length: f.durationFrames }, (_, i) => ({
    frame: i,
    width: 8,
    height: 8,
    pixelSha256: 'p' + i,
    meanLuma: 20,
    diffPrev: f.diffAt.includes(i) ? 0.4 : 0.01
  }))
  const vs = sceneCutsGate.run(
    base({ stage: 'P', plan: plan({ durationFrames: f.durationFrames, cuts: f.cuts }), frameStats: stats })
  ) as GateVerdict[]
  assert.ok(clean(vs), JSON.stringify(vs))
})

test('GT-G20-05 采样区缺 expect → block（tests/fixtures/gates/region-colors/must-fail）', () => {
  const f = fx('region-colors/must-fail/no-expect.json')
  const m = manifestOf({ acceptance: { colorDeviation: { sampleRegions: [f.region] } } })
  const vs = regionColorsGate.run(
    base({
      stage: 'P',
      plan: plan({ components: [{ id: 'shot.x', version: '1.0.0' }] }),
      manifestSet: new Map([['shot.x@1.0.0', m]]),
      frameStats: [{ frame: 0, width: 8, height: 8, pixelSha256: 'p', meanLuma: 20, diffPrev: 0 }]
    })
  ) as GateVerdict[]
  assert.ok(blocked(vs))
})
test('GR-G20-02 notJudged 合规 + 一个可判区 → pass（至少一个可判区）', () => {
  const f = fx('region-colors/must-pass/not-judged.json')
  const m = manifestOf({ acceptance: { colorDeviation: { sampleRegions: [f.region, f.judgeable] } } })
  const vs = regionColorsGate.run(
    base({
      stage: 'P',
      plan: plan({ components: [{ id: 'shot.x', version: '1.0.0' }] }),
      manifestSet: new Map([['shot.x@1.0.0', m]]),
      frameStats: [{ frame: 0, width: 8, height: 8, pixelSha256: 'p', meanLuma: 20, diffPrev: 0 }]
    })
  ) as GateVerdict[]
  assert.ok(clean(vs), JSON.stringify(vs))
})

test('GT-G20-JUDGE-01 所有区域都 notJudged → COL-NO-JUDGEABLE 阻断', () => {
  const f = fx('region-colors/must-fail/all-not-judged.json')
  const m = manifestOf({ acceptance: { colorDeviation: { sampleRegions: f.regions } } })
  const vs = regionColorsGate.run(
    base({
      stage: 'P',
      plan: plan({ components: [{ id: 'shot.x', version: '1.0.0' }] }),
      manifestSet: new Map([['shot.x@1.0.0', m]]),
      frameStats: [{ frame: 0, width: 8, height: 8, pixelSha256: 'p', meanLuma: 20, diffPrev: 0 }]
    })
  ) as GateVerdict[]
  assert.ok(
    vs.some((v) => v.ruleId === 'G20/COL-NO-JUDGEABLE' && v.status === 'block'),
    JSON.stringify(vs)
  )
})

test('GT-G31-01 跳门 → block（tests/fixtures/gates/delivery-evidence/must-fail）', () => {
  const f = fx('delivery-evidence/must-fail/skip.json')
  const vs = deliveryEvidenceGate.run(
    base({
      stage: 'PUB',
      plan: plan({ gates: f.planGates }),
      priorVerdicts: f.executed.map((g: string) => ({
        gateId: g,
        stage: g === 'G25' ? 'PUB' : 'A',
        ruleId: g + '/A',
        status: 'pass'
      })),
      skippedByBlock: f.skippedByBlock
    })
  ) as GateVerdict[]
  assert.ok(blocked(vs))
})
test('GR-G31-02 全部门执行且无非 pass → pass', () => {
  const f = fx('delivery-evidence/must-pass/ok.json')
  const vs = deliveryEvidenceGate.run(
    base({
      fingerprint: {
        entry: 'full',
        status: 'qualified',
        gatesExecuted: f.executed,
        forcedGates: [],
        waivers: [],
        envDriftAllowed: false
      },
      stage: 'PUB',
      plan: plan({ gates: f.planGates }),
      priorVerdicts: f.executed.map((g: string) => ({
        gateId: g,
        stage: g === 'G25' ? 'PUB' : 'A',
        ruleId: g + '/A',
        status: 'pass'
      })),
      skippedByBlock: f.skippedByBlock
    })
  ) as GateVerdict[]
  assert.ok(clean(vs), JSON.stringify(vs))
})

test('GT-G17-08 色彩元数据不符 → block（tests/fixtures/gates/media-integrity/must-fail）', () => {
  const f = fx('media-integrity/must-fail/color-space.json')
  const vs = mediaIntegrityGate.run(
    base({
      stage: 'P',
      plan: plan({ encodeSpec: f.spec, durationFrames: 24, fps: 24 }),
      media: { path: 'out.mp4', probe: f.probe, audio: null }
    })
  ) as GateVerdict[]
  assert.ok(blocked(vs), JSON.stringify(vs))
})
test('GR-G17-01 八项全等 → pass', () => {
  const f = fx('media-integrity/must-pass/ok.json')
  const vs = mediaIntegrityGate.run(
    base({
      stage: 'P',
      plan: plan({ encodeSpec: f.spec, durationFrames: 24, fps: 24 }),
      media: { path: 'out.mp4', probe: f.probe, audio: null }
    })
  ) as GateVerdict[]
  assert.ok(clean(vs), JSON.stringify(vs))
})

test('GT-G21-01 LUFS 偏离目标 → block（tests/fixtures/gates/audio-quality/must-fail）', () => {
  const f = fx('audio-quality/must-fail/lufs-off.json')
  const p = plan({
    encodeSpec: { streamLayout: 'video+audio' } as never,
    thresholds: { ...DEFAULT_THRESHOLDS, lufs: f.target.lufs, truePeakDbtp: f.target.truePeakDbtp }
  })
  const vs = audioQualityGate.run(
    base({
      stage: 'P',
      plan: p,
      project: {
        ...base().project,
        thresholds: p.thresholds,
        audio: [{ id: 'a', src: 'a.wav', startSeconds: 0, durationSeconds: 1 }]
      },
      media: { path: 'out.mp4', probe: { format: { durationSec: 1, formatName: 'mp4' }, streams: [] }, audio: f.audio }
    })
  ) as GateVerdict[]
  assert.ok(blocked(vs), JSON.stringify(vs))
})
test('GR-G21-01 目标内 → pass', () => {
  const f = fx('audio-quality/must-pass/ok.json')
  const p = plan({
    encodeSpec: { streamLayout: 'video+audio' } as never,
    thresholds: { ...DEFAULT_THRESHOLDS, lufs: f.target.lufs, truePeakDbtp: f.target.truePeakDbtp }
  })
  const vs = audioQualityGate.run(
    base({
      stage: 'P',
      plan: p,
      project: {
        ...base().project,
        thresholds: p.thresholds,
        audio: [{ id: 'a', src: 'a.wav', startSeconds: 0, durationSeconds: 1 }]
      },
      media: { path: 'out.mp4', probe: { format: { durationSec: 1, formatName: 'mp4' }, streams: [] }, audio: f.audio }
    })
  ) as GateVerdict[]
  assert.ok(clean(vs), JSON.stringify(vs))
})
test('GT-G17-03 帧率不符 → block（tests/fixtures/gates/media-integrity/must-fail/fps-mismatch.json）', () => {
  const f = fx('media-integrity/must-fail/fps-mismatch.json')
  const vs = mediaIntegrityGate.run(
    base({
      stage: 'P',
      plan: plan({ encodeSpec: f.spec, durationFrames: 24, fps: 24 }),
      media: { path: 'out.mp4', probe: f.probe, audio: null }
    })
  ) as GateVerdict[]
  assert.ok(blocked(vs), JSON.stringify(vs))
})

test('GR-G21-02 声明过的静音段不误伤 → 不 block（tests/fixtures/gates/audio-quality/must-pass/declared-silence.json）', () => {
  const f = fx('audio-quality/must-pass/declared-silence.json')
  const p = plan({
    encodeSpec: { streamLayout: 'video+audio' } as never,
    thresholds: { ...DEFAULT_THRESHOLDS, lufs: f.target.lufs, truePeakDbtp: f.target.truePeakDbtp }
  })
  const proj = {
    ...base().project,
    thresholds: p.thresholds,
    audio: [{ id: 'a', src: 'a.wav', startSeconds: 0, durationSeconds: 1, silentSegments: f.declaredSilence }]
  }
  const vs = audioQualityGate.run(
    base({
      stage: 'P',
      plan: p,
      project: proj,
      media: { path: 'out.mp4', probe: { format: { durationSec: 1, formatName: 'mp4' }, streams: [] }, audio: f.audio }
    })
  ) as GateVerdict[]
  assert.ok(clean(vs), JSON.stringify(vs))
})

test('GT-G21-06 几乎全静音 → block（卡上只允许 block/needs-threshold）', () => {
  const f = fx('audio-quality/must-fail/silent-source.json')
  const p = plan({
    encodeSpec: { streamLayout: 'video+audio' } as never,
    thresholds: { ...DEFAULT_THRESHOLDS, lufs: f.target.lufs, truePeakDbtp: f.target.truePeakDbtp }
  })
  const proj = {
    ...base().project,
    thresholds: p.thresholds,
    audio: [{ id: 'a', src: 'a.wav', startSeconds: 0, durationSeconds: 1 }]
  }
  const vs = audioQualityGate.run(
    base({
      stage: 'P',
      plan: p,
      project: proj,
      media: { path: 'out.mp4', probe: { format: { durationSec: 1, formatName: 'mp4' }, streams: [] }, audio: f.audio }
    })
  ) as GateVerdict[]
  assert.ok(blocked(vs), JSON.stringify(vs))
})

test('GN-G21-04 无目标值 → needs-threshold（不得 pass）', () => {
  const f = fx('audio-quality/must-fail/no-target.json')
  const p = plan({
    encodeSpec: { streamLayout: 'video+audio' } as never,
    thresholds: { ...DEFAULT_THRESHOLDS, lufs: null, truePeakDbtp: null }
  })
  const vs = audioQualityGate.run(
    base({
      stage: 'P',
      plan: p,
      project: {
        ...base().project,
        thresholds: p.thresholds,
        audio: [{ id: 'a', src: 'a.wav', startSeconds: 0, durationSeconds: 1 }]
      },
      media: { path: 'out.mp4', probe: { format: { durationSec: 1, formatName: 'mp4' }, streams: [] }, audio: f.audio }
    })
  ) as GateVerdict[]
  assert.deepEqual(statuses(vs), ['needs-threshold'])
})

// 归因表要与从 plan.components 重算的结果一致（G23/ATTR-OVERLAP 会比对长度）
const attrPlan = () =>
  plan({
    components: [
      {
        id: 'shot.x',
        version: '1.0.0',
        granularity: 'shot',
        modality: 'dom',
        startFrame: 0,
        endFrame: 24,
        parent: null,
        instancePath: 'main',
        instanceSeed: 1,
        themeTokensUsed: [],
        manifestDigest: 'm',
        moduleDigest: 'b',
        acceptance: {},
        capabilities: { requiresWebGL: false, requiresThree: false, requiresPixi: false, perFrameRender: false },
        drawContract: { perFrameRender: false, awaitReady: true, deterministic: true }
      }
    ],
    frameAttribution: {
      kind: 'ranges',
      ranges: [{ start: 0, end: 24, active: [{ id: 'shot.x', version: '1.0.0', depth: 1 }] }]
    }
  })

test('GT-G23-01 失败规则无 objectRef → block（tests/fixtures/gates/failure-attribution/must-fail）', () => {
  const f = fx('failure-attribution/must-fail/unattributed.json')
  const vs = failureAttributionGate.run(
    base({
      stage: 'P',
      plan: attrPlan(),
      report: { status: 'fail', rules: f.rules, toolVersions: {}, thresholdSource: [], gateStatus: 'block' }
    })
  ) as GateVerdict[]
  assert.ok(blocked(vs), JSON.stringify(vs))
})
test('GR-G23-01 失败规则带组件 + frameRange → pass', () => {
  const f = fx('failure-attribution/must-pass/ok.json')
  const vs = failureAttributionGate.run(
    base({
      stage: 'P',
      plan: attrPlan(),
      report: { status: 'fail', rules: f.rules, toolVersions: {}, thresholdSource: [], gateStatus: 'block' }
    })
  ) as GateVerdict[]
  assert.ok(clean(vs), JSON.stringify(vs))
})

test('GT-G03-08 越权读主题 token → block（tests/fixtures/gates/theme-usage/must-fail）', () => {
  const f = fx('theme-usage/must-fail/unauthorized-read.json')
  const vs = themeUsageGate.run(base({ stage: 'M', themeViolations: f.violations })) as GateVerdict[]
  assert.ok(blocked(vs), JSON.stringify(vs))
})
test('GR-G03-03 无越权读 → pass；无观测 → needs-evidence', () => {
  const f = fx('theme-usage/must-pass/ok.json')
  const ok = themeUsageGate.run(base({ stage: 'M', themeViolations: f.violations })) as GateVerdict[]
  assert.ok(clean(ok), JSON.stringify(ok))
  const unobserved = themeUsageGate.run(base({ stage: 'M' })) as GateVerdict[]
  assert.deepEqual(statuses(unobserved), ['needs-evidence'])
})

/**步骤 3 的机械核对：每道已实现的门都必须有 must-fail 与 must-pass 两侧。 */
test('UT-FIX-06 已实现门禁的两侧夹具齐全（缺一即失败）', () => {
  const implemented = [
    'project-schema',
    'slot-values',
    'theme-contract',
    'theme-usage',
    'component-integrity',
    'asset-integrity',
    'host-structure',
    'host-lint',
    'resource-readiness',
    'reference-closure',
    'resource-budget',
    'render-environment',
    'render-log',
    'frame-integrity',
    'render-progress',
    'media-integrity',
    'frame-continuity',
    'scene-cuts',
    'region-colors',
    'audio-quality',
    'failure-attribution',
    'component-publication',
    'dependency-regression',
    'theme-isolation',
    'contract-version',
    'delivery-evidence'
  ]
  const missing: string[] = []
  for (const g of implemented) {
    for (const side of ['must-fail', 'must-pass']) {
      const dir = join(root, 'tests/fixtures/gates', g, side)
      if (!existsSync(dir) || readdirSync(dir).length === 0) missing.push(g + '/' + side)
    }
  }
  assert.deepEqual(missing, [], '每道已实现的门都要有两侧夹具')
})

// ────────────────────────── 新增门：G30 ──────────────────────────

test('GR-G30-01 契约快照/版本号/文档三处一致 → pass（tests/fixtures/gates/contract-version/must-pass）', () => {
  const f = fx('contract-version/must-pass/ok.json')
  const vs = contractVersionGate.run(
    base({ stage: 'PUB', plan: plan({ planVersion: f.planVersion, sdkVersion: f.sdkVersion }) })
  ) as GateVerdict[]
  assert.ok(clean(vs), JSON.stringify(vs))
  assert.ok(vs.some((v) => v.ruleId === 'G30/PUB-OK'))
})

test('GT-G30-01 冻结快照里有当前代码已删掉的字段 → block（must-fail/contract-break）', () => {
  const vs = contractVersionGate.run(
    base({
      stage: 'PUB',
      plan: plan({ planVersion: PLAN_VERSION, sdkVersion: SDK_VERSION }),
      root: join(root, 'tests/fixtures/gates/contract-version/must-fail/contract-break')
    })
  ) as GateVerdict[]
  assert.ok(
    vs.some((v) => v.ruleId === 'G30/PUB-VERSION-BREAK' && v.status === 'block'),
    JSON.stringify(vs)
  )
})

test('GT-G30-02 有版本线迁移但没有迁移说明 → block（must-fail/migration-gap）', () => {
  const vs = contractVersionGate.run(
    base({
      stage: 'PUB',
      plan: plan({ planVersion: PLAN_VERSION, sdkVersion: SDK_VERSION }),
      root: join(root, 'tests/fixtures/gates/contract-version/must-fail/migration-gap')
    })
  ) as GateVerdict[]
  assert.ok(
    vs.some((v) => v.ruleId === 'G30/PUB-MIGRATION-MISSING' && v.status === 'block'),
    JSON.stringify(vs)
  )
})

test('GT-G30-02b plan 声明了旧 planVersion → block（must-fail/plan-version.json）', () => {
  const f = fx('contract-version/must-fail/plan-version.json')
  const vs = contractVersionGate.run(
    base({ stage: 'PUB', plan: plan({ planVersion: f.planVersion, sdkVersion: PLAN_VERSION }) })
  ) as GateVerdict[]
  assert.ok(
    vs.some((v) => v.ruleId === 'G30/PUB-PLAN-UNSUPPORTED' && v.status === 'block'),
    JSON.stringify(vs)
  )
})

// ────────────────────────── 新增门：G25 / G29 ──────────────────────────

const tokensFor = {
  'color.surface': '#0f172a',
  'color.text': '#e2e8f0',
  'color.accent': '#38bdf8',
  'type.family.body': 'sans-serif'
}

function compRoot(name: string, manifest: any, src: string, opts: { index?: 'good' | 'none' } = {}) {
  const dir = join(root, 'out/gates/two-sided', name)
  rmSync(dir, { recursive: true, force: true })
  const d = join(dir, 'components/shots/x')
  mkdirSync(join(d, 'src'), { recursive: true })
  writeFileSync(join(d, 'manifest.json'), JSON.stringify(manifest))
  writeFileSync(join(d, 'src/index.ts'), src)
  if (opts.index !== 'none') {
    const idx = buildRegistryIndex(dir, '2026-12-08T00:00:00.000Z')
    mkdirSync(join(dir, 'components/registry'), { recursive: true })
    writeFileSync(join(dir, 'components/registry/index.json'), JSON.stringify(idx))
  }
  return { dir, comp: d }
}

const publishReady = {
  baseline: { available: true, ref: 'main', diffFiles: ['components/shots/x/src/index.ts'] },
  contractTests: [
    {
      componentId: 'shot.x',
      version: '1.0.0',
      runs: sampleRuns()
    }
  ],
  bundleInputs: { 'shot.x@1.0.0': ['components/shots/x/src/index.ts'] }
}

test('GT-G25-01 字段无消费方 → block（tests/fixtures/gates/component-publication/must-fail）', () => {
  const f = fx('component-publication/must-fail/no-consumer.json')
  const m = manifestOf(f.manifestPatch)
  const c = compRoot('componentPublicationGate-fail', m, 'export default {}')
  const vs = componentPublicationGate.run(
    base({
      stage: 'PUB',
      plan: plan({ gates: ['G25'], sdkVersion: '0.1.0' }),
      manifestSet: new Map([['shot.x@1.0.0', m]]),
      root: c.dir,
      componentDirs: { 'shot.x': c.comp },
      publish: { ...publishReady, contractTests: samplePublish(c.dir).contractTests }
    })
  ) as GateVerdict[]
  assert.ok(blocked(vs), JSON.stringify(vs))
})

test('GR-G25-01 合法组件入库 → pass（tests/fixtures/gates/component-publication/must-pass）', () => {
  const f = fx('component-publication/must-pass/ok.json')
  const m = manifestOf(f.manifestPatch)
  const c = compRoot('componentPublicationGate-pass', m, 'export default {}')
  const vs = componentPublicationGate.run(
    base({
      stage: 'PUB',
      plan: plan({ gates: ['G25'], sdkVersion: '0.1.0' }),
      manifestSet: new Map([['shot.x@1.0.0', m]]),
      root: c.dir,
      componentDirs: { 'shot.x': c.comp },
      publish: { ...publishReady, contractTests: samplePublish(c.dir).contractTests }
    })
  ) as GateVerdict[]
  assert.ok(clean(vs), JSON.stringify(vs))
})

test('GT-G29-01 库内字面色值 → block（tests/fixtures/gates/theme-isolation/must-fail）', () => {
  const f = fx('theme-isolation/must-fail/literal.json')
  const c = compRoot('themeIsolationGate-fail', manifestOf(), f.src)
  const vs = themeIsolationGate.run(
    base({
      stage: 'PUB',
      plan: plan({ gates: ['G29'], sdkVersion: '0.1.0' }),
      root: c.dir,
      publish: { ...publishReady, contractTests: samplePublish(c.dir).contractTests },
      artifact: { themeResolved: { id: 'dark-grid', tokens: tokensFor } }
    })
  ) as GateVerdict[]
  assert.ok(blocked(vs), JSON.stringify(vs))
})

test('GR-G29-01 只读 token 的源码 → pass（tests/fixtures/gates/theme-isolation/must-pass）', () => {
  const f = fx('theme-isolation/must-pass/clean.json')
  const c = compRoot('themeIsolationGate-pass', manifestOf(), f.src)
  const vs = themeIsolationGate.run(
    base({
      stage: 'PUB',
      plan: plan({ gates: ['G29'], sdkVersion: '0.1.0' }),
      root: c.dir,
      publish: { ...publishReady, contractTests: samplePublish(c.dir).contractTests },
      artifact: { themeResolved: { id: 'dark-grid', tokens: tokensFor } }
    })
  ) as GateVerdict[]
  assert.ok(
    vs.some((v) => v.ruleId === 'G29/PUB-OK' && v.status === 'pass'),
    JSON.stringify(vs)
  )
})

test('GT-G27-01 有 diff 无报告 → block（tests/fixtures/gates/dependency-regression/must-fail）', () => {
  const f = fx('dependency-regression/must-fail/lockfile-no-report.json')
  const vs = dependencyRegressionGate.run(
    base({
      stage: 'PUB',
      publish: {
        baseline: { available: true, ref: 'main', diffFiles: f.diffFiles },
        ...(f.regressionReport ? { regressionReport: f.regressionReport } : {})
      }
    })
  ) as GateVerdict[]
  assert.ok(blocked(vs), JSON.stringify(vs))
})

test('GR-G27-02 报告四类齐全 → pass（tests/fixtures/gates/dependency-regression/must-pass）', () => {
  const f = fx('dependency-regression/must-pass/complete.json')
  const vs = dependencyRegressionGate.run(
    base({
      stage: 'PUB',
      publish: {
        baseline: { available: true, ref: 'main', diffFiles: f.diffFiles },
        regressionReport: f.regressionReport
      }
    })
  ) as GateVerdict[]
  assert.ok(clean(vs), JSON.stringify(vs))
})

function scenario(
  name: string,
  gate: typeof projectSchemaGate,
  setup: () => Record<string, unknown>,
  rule: string,
  status = 'block'
) {
  test(name, async () => {
    const vs = await gate.run(base({ stage: gate.stage, ...setup() }))
    assert.ok(
      vs.some((v) => v.ruleId === rule && v.status === status),
      JSON.stringify(vs)
    )
    if (status !== 'block') assert.ok(!blocked(vs))
    if (status === 'pass') assert.ok(vs.every((v) => v.status === 'pass'))
  })
}
for (const [name, fields, rule] of [
  ['GT-G01-02 未知字段', { unknown: true }, 'FIELD'],
  ['GT-G01-03 零帧率', { fps: 0 }, 'FPS'],
  ['GT-G01-04 空时长', { durationFrames: 0 }, 'DURATION'],
  ['GT-G01-05 非整帧时长', { durationFrames: 0.5 }, 'DURATION'],
  ['GR-G01-02 最小画幅和单帧', { durationFrames: 1 }, 'OK']
] as const)
  scenario(
    name,
    projectSchemaGate,
    () => {
      const project = fx('project-schema/must-pass/ok.json')
      project.timeline[0].durationFrames = 1
      return { project: { ...project, ...fields } }
    },
    'G1/SCHEMA-' + rule,
    rule === 'OK' ? 'pass' : 'block'
  )

const instance = () => fx('component-integrity/must-pass/ok.json').components[0]
const manifests = (changes: Partial<ComponentManifest> = {}) => new Map([['shot.x@1.0.0', manifestOf(changes)]])
for (const [name, spec, value, rule] of [
  ['GT-G02-02 必填空缺', { type: 'text' }, undefined, 'REQUIRED'],
  ['必填文本显式写 null 时报告类型错误', { type: 'text' }, null, 'TYPE'],
  ['必填文本允许空字符串', { type: 'text' }, '', 'OK'],
  ['GT-G02-03 序列溢出', { type: 'series', maxItems: 1 }, [1, 2], 'MAXITEMS'],
  ['GT-G02-04 非文本', { type: 'text' }, 1, 'TYPE'],
  ['GT-G02-05 超出区间', { type: 'number', range: [1, 3] }, 4, 'RANGE'],
  ['GT-G02-06 枚举外', { type: 'enum', enum: ['a'] }, 'b', 'ENUM'],
  ['GT-G02-07 嵌套实例独立校验', { type: 'text' }, 1, 'TYPE'],
  ['GR-G02-02 序列上界', { type: 'series', maxItems: 1 }, [1], 'OK']
] as const)
  scenario(
    name,
    slotValuesGate,
    () => {
      const nested = name.startsWith('GT-G02-07')
      const components = [instance()]
      if (nested) components.push({ ...instance(), instancePath: 'a/b', parent: 'a' })
      return {
        plan: plan({ components }),
        manifestSet: manifests({
          inputs: [{ name: 'x', required: true, ...structuredClone(spec) }] as ComponentManifest['inputs']
        }),
        slotsByPath: { a: value === undefined ? {} : { x: nested ? 'ok' : value }, 'a/b': { x: value } }
      }
    },
    'G2/SLOT-' + rule,
    rule === 'OK' ? 'pass' : 'block'
  )

for (const [name, token, rule] of [
  ['GT-G03-01 未定义引用', '{missing}', 'UNRESOLVED'],
  ['GT-G03-02 循环引用', '{color.surface}', 'CYCLE']
] as const)
  scenario(
    name,
    themeContractGate,
    () => ({
      root: workDirWithSeed(rule, undefined, {
        'components/themes/dark-grid/theme.json': JSON.stringify({
          id: 'dark-grid',
          primitives: {},
          semantic: { 'color.surface': token }
        })
      })
    }),
    'G3/THEME-' + rule
  )
scenario(
  'GT-G03-04 缺消费项',
  themeContractGate,
  () => ({
    plan: plan({ components: [instance()] }),
    manifestSet: manifests({ themeTokens: { consumes: ['color.missing'] } })
  }),
  'G3/THEME-UNRESOLVED'
)
scenario(
  'GT-G03-11 注入值不一致',
  themeContractGate,
  () => ({ artifact: { themeResolved: { tokens: { 'color.surface': '#fff' } } } }),
  'G3/THEME-MISMATCH'
)

scenario(
  'GT-G04-01 五层嵌套',
  componentIntegrityGate,
  () => ({
    plan: plan({
      components: Array.from({ length: 5 }, (_, i) => ({
        ...instance(),
        instancePath: 'a/'.repeat(i) + 'a',
        parent: i ? 'a/'.repeat(i - 1) + 'a' : null
      }))
    }),
    manifestSet: manifests({ children: { allowedGranularity: ['shot'] } })
  }),
  'G4/COMP-DEPTH'
)
scenario(
  'GT-G04-03 禁用三维时引用 three',
  componentIntegrityGate,
  () => ({
    plan: plan({ components: [instance()], renderMode: 'no-3d' }),
    manifestSet: manifests({ modality: 'three' })
  }),
  'G4/COMP-MODE'
)
scenario(
  'GT-G04-05 篡改 bundle',
  componentIntegrityGate,
  () => ({
    plan: plan({ components: [instance()] }),
    manifestSet: manifests(),
    workDir: workDirWithSeed('digest', undefined, { 'x.js': 'changed' }),
    artifact: { componentClosure: [{ ...instance(), bundleFile: 'x.js', moduleDigest: sha('original') }] }
  }),
  'G4/COMP-DIGEST-MISMATCH'
)
scenario(
  'GT-G04-06 原语误用',
  componentIntegrityGate,
  () => ({ plan: plan({ components: [{ ...instance(), id: 'draw.line' }] }) }),
  'G4/COMP-ID-UNRESOLVED'
)
test('GT-G04-07 原子作父节点时归因到父组件', async () => {
  const set = manifests({ granularity: 'atom', children: { allowedGranularity: ['shot'] } })
  set.set('shot.child@1.0.0', manifestOf({ id: 'shot.child' }))
  const components = [
    { ...instance(), granularity: 'atom' },
    { ...instance(), id: 'shot.child', instancePath: 'a/b', parent: 'a' }
  ]
  const vs = await componentIntegrityGate.run(base({ plan: plan({ components }), manifestSet: set }))
  assert.ok(
    vs.some((v) => v.ruleId === 'G4/COMP-DEPTH' && v.status === 'block' && v.objectId === 'shot.x@1.0.0'),
    JSON.stringify(vs)
  )
})
function loadedPlan(components: RenderPlan['components'], renderMode: RenderPlan['renderMode'] = 'standard') {
  const body = fx('component-integrity/must-pass/module.json').body
  const closure = components.map((c) => ({ ...c, moduleDigest: sha(body), bundleFile: c.id + '.js' }))
  return {
    plan: plan({ components: closure, renderMode }),
    workDir: workDirWithSeed(
      'ok-load-' + components.length,
      undefined,
      Object.fromEntries(closure.map((c) => [c.bundleFile, body]))
    ),
    artifact: { componentClosure: closure },
    loadedModules: closure.map((c) => ({ src: './' + c.bundleFile, digest: c.moduleDigest }))
  }
}
scenario(
  'GR-G04-02 原子叶子',
  componentIntegrityGate,
  () => ({
    ...loadedPlan([{ ...instance(), granularity: 'atom' }]),
    manifestSet: manifests({ granularity: 'atom' })
  }),
  'G4/COMP-OK',
  'pass'
)
scenario(
  'GR-G04-03 纯 DOM',
  componentIntegrityGate,
  () => ({ ...loadedPlan([instance()], 'no-3d'), manifestSet: manifests() }),
  'G4/COMP-OK',
  'pass'
)
scenario(
  'GT-G06-06 无宿主页',
  hostStructureGate,
  () => ({ workDir: workDirWithSeed('missing-page') }),
  'G6/HOST-NO-INDEX'
)
scenario(
  'GT-G06-07 宿主页与自报不一致',
  hostStructureGate,
  () => ({
    workDir: workDirWithSeed('bad-page', '<div data-composition-id="changed"></div>'),
    artifact: {
      structureFacts: {
        compositionRootCount: 1,
        compositionId: 'x',
        hasNoTimelineFlag: false,
        timelineRegistryShape: 'none'
      }
    }
  }),
  'G6/HOST-MISMATCH'
)
scenario(
  'GN-G07-03 无 lint 工具',
  hostLintGate,
  () => ({ root: workDirWithSeed('no-lint') }),
  'G7/LINT-TOOL',
  'not-implemented'
)
for (const [name, change, rule, status] of [
  ['GT-G08-01 字体未就绪', { fonts: { families: [], readyResolved: false } }, 'READY-FONTS-TIMEOUT', 'block'],
  ['GT-G08-02 未就绪承诺', { readyPromises: [{ instancePath: 'a', resolved: false }] }, 'READY-PROMISE', 'block'],
  ['GT-G08-03 空图片', { images: [{ src: 'x', naturalWidth: 0 }] }, 'READY-IMAGE', 'block'],
  ['GN-G08-04 请求仍在途', { pendingRequests: ['x'] }, 'READY-RESOURCE-PENDING', 'warn'],
  ['GN-G08-05 超时', { timedOut: true }, 'READY-TIMEOUT', 'needs-evidence'],
  ['GR-G08-02 同步组件', { readyPromises: [] }, 'READY-OK', 'pass']
] as const)
  scenario(
    name,
    resourceReadinessGate,
    () => ({ probe: { ...fx('resource-readiness/must-pass/ok.json'), ...change } }),
    'G8/' + rule,
    status
  )
for (const [name, url, rule] of [
  ['GT-G09-01 外链', 'http://example.invalid/x', 'EXTERNAL'],
  ['GT-G09-02 绝对路径', '/outside', 'ESCAPE'],
  ['GR-G09-02 宿主图标', 'favicon.ico', 'OK']
] as const)
  scenario(
    name,
    referenceClosureGate,
    () => ({ workDir: workDirWithSeed(rule, '<img src="' + url + '">') }),
    'G9/REF-' + rule,
    rule === 'OK' ? 'pass' : 'block'
  )
scenario(
  'GT-G10-02 空间不足',
  resourceBudgetGate,
  () => ({
    workDir: workDirWithSeed('disk'),
    plan: plan({
      outputWidth: 100000,
      outputHeight: 100000,
      compositionWidth: 100000,
      compositionHeight: 100000,
      durationFrames: 100000
    })
  }),
  'G10/SCALE-DISK'
)
scenario(
  'GT-G11-02 多工作进程未声明漂移',
  captureArgumentsGate,
  () => ({ argv: ['--workers=2'] }),
  'G11/ENV-WORKERS-DRIFT'
)
scenario(
  'GT-G11-03 模式冲突',
  toolchainVersionsGate,
  () => ({ plan: plan({ renderMode: 'no-3d', components: [{ ...instance(), modality: 'three' }] }) }),
  'G11/ENV-MODE-CONFLICT'
)
for (const [name, drop] of [
  ['GT-G11-08 硬件 GPU 开关缺失', '--browser-gpu'],
  ['GT-G11-09 严格开关缺失', '--strict']
] as const)
  scenario(
    name,
    captureArgumentsGate,
    () => ({ argv: fx('render-environment/must-pass/ok.json').argv.filter((x: string) => x !== drop) }),
    'G11/ENV-FLAG-MISSING'
  )

scenario(
  'GR-G04-02 嵌套原子叶子',
  componentIntegrityGate,
  () => {
    const set = manifests({ children: { allowedGranularity: ['atom'] } })
    set.set('atom.x@1.0.0', manifestOf({ id: 'atom.x', granularity: 'atom' }))
    return {
      ...loadedPlan([
        instance(),
        { ...instance(), id: 'atom.x', granularity: 'atom', parent: 'a', instancePath: 'a/b' }
      ]),
      manifestSet: set
    }
  },
  'G4/COMP-OK',
  'pass'
)

function executable(name: string, path: string, output: string) {
  const dir = workDirWithSeed(name, undefined, { [path]: "#!/bin/sh\nprintf '%s\\n' '" + output + "'\n" })
  chmodSync(join(dir, path), 0o755)
  return dir
}
for (const [name, rules, rule, status] of [
  ['GT-G07-02 未列入白名单', ['unlisted'], 'WARN-UNLISTED', 'block'],
  [
    'GR-G07-02 三项白名单只告警',
    ['gpu_stall_readpixels', 'pcfsoft_deprecated', 'favicon_404'],
    'WARN-GPU-STALL',
    'warn'
  ]
] as const)
  scenario(
    name,
    hostLintGate,
    () => ({
      root: executable(
        rule,
        'node_modules/.bin/hyperframes',
        JSON.stringify({
          ok: true,
          errorCount: 0,
          warningCount: rules.length,
          findings: rules.map((r) => ({ rule: r, severity: 'warning' }))
        })
      )
    }),
    'G7/LINT-' + rule,
    status
  )
test('GT-G10-05 自对比需双份空间', async () => {
  const workDir = workDirWithSeed('disk-double')
  const { bavail, bsize } = statfsSync(workDir)
  const oneFrame = Math.ceil(320 * 240 * 4 * 1.05)
  const durationFrames = Math.floor((bavail * bsize * 0.75) / oneFrame)
  for (const reproStrategy of ['none', 'self-compare']) {
    const vs = await resourceBudgetGate.run(
      base({
        workDir,
        project: {
          ...base().project,
          thresholds: { ...DEFAULT_THRESHOLDS, diskSafetyFactor: 1, pixelBudget: Number.MAX_SAFE_INTEGER }
        },
        plan: plan({ durationFrames, reproStrategy })
      })
    )
    assert.equal(
      vs.some((v) => v.ruleId === 'G10/SCALE-DISK' && v.status === 'block'),
      reproStrategy === 'self-compare',
      JSON.stringify(vs)
    )
  }
})
test('GT-G11-01 拒绝不匹配的浏览器版本', async () => {
  const old = process.env.HYPERFRAMES_BROWSER_PATH
  try {
    process.env.HYPERFRAMES_BROWSER_PATH = join(executable('chrome-version', 'chrome', 'Chrome 1.2.3.4'), 'chrome')
    const vs = await toolchainVersionsGate.run(base())
    assert.ok(vs.some((v) => v.ruleId === 'G11/ENV-CHROME-VERSION' && v.status === 'block' && v.current === '1.2.3.4'))
  } finally {
    if (old === undefined) delete process.env.HYPERFRAMES_BROWSER_PATH
    else process.env.HYPERFRAMES_BROWSER_PATH = old
  }
})
const logStage = (metaEvents: unknown[], patterns: unknown[] = []) => ({
  argv: ['--debug'],
  frameStage: { exitCode: 0, signal: null, metaEvents, renderLog: { path: 'log', patterns } }
})
const completed = [{ phase: 'render', status: 'end' }]
scenario(
  'GT-G12-02 就绪超时',
  renderLogGate,
  () => logStage(completed, [{ pattern: 'sub_timeline_readiness_timeout', line: 'timeout' }]),
  'G12/LOG-READINESS-TIMEOUT'
)
scenario(
  'GT-G12-03 探针未结束',
  renderLogGate,
  () => logStage([{ phase: 'browser_probe', status: 'start' }]),
  'G12/META-STUCK-PROBE'
)
scenario(
  'GT-G12-FONT 动态文本缺字即使正常退出也阻断',
  renderLogGate,
  () => ({ ...logStage(completed), fontError: '__renderSdk:font-error E_FONT_GLYPH_MISSING: U+5B57' }),
  'G12/FONT-COVERAGE'
)
scenario(
  'GT-G12-04 零退出码但事件报错',
  renderLogGate,
  () => logStage([{ phase: 'render', status: 'error' }]),
  'G12/META-ERROR'
)
scenario('GN-G12-05 缺元数据', renderLogGate, () => logStage([]), 'G12/META-MISSING', 'needs-evidence')
scenario(
  'GR-G12-01 GPU stall 告警',
  renderLogGate,
  () => logStage(completed, [{ pattern: 'GPU stall due to ReadPixels' }]),
  'G12/EXIT-OK',
  'pass'
)
scenario(
  'GR-G12-03 允许图标加载失败',
  renderLogGate,
  () => logStage(completed, [{ pattern: 'Failed to load', exempted: true, line: 'favicon.ico 404' }]),
  'G12/EXIT-OK',
  'pass'
)
const sizes = (width: number, height: number, gaps: number[] = []) => ({
  plan: plan({ outputWidth: 1920, outputHeight: 1080 }),
  frameStage: { frames: { count: 24, sizes: Array.from({ length: 24 }, () => ({ width, height })), naming: { gaps } } }
})
scenario('GT-G14-02 输出尺寸错误', frameIntegrityGate, () => sizes(320, 240), 'G14/FRM-SIZE')
scenario('GT-G14-03 帧号缺失', frameIntegrityGate, () => sizes(1920, 1080, [4]), 'G14/FRM-GAPS')
scenario('GR-G14-02 输出与合成尺寸不同', frameIntegrityGate, () => sizes(1920, 1080), 'G14/FRM-OK', 'pass')
const timing = (totalMs: number, granularityNs = 1) => ({
  frameStage: {
    timingObserved: { intervalsMs: [40, 40], maxGapMs: 40, totalMs, granularityNs },
    timingReported: { totalMs: 1e9, maxGapMs: 1e9 }
  }
})
scenario('GT-G15-02 总时长超限', renderProgressGate, () => timing(1e9), 'G15/STALL-TOTAL')
scenario(
  'GN-G15-03 粗粒度时间戳',
  renderProgressGate,
  () => timing(80, 1000000),
  'G15/STALL-GRANULARITY',
  'needs-evidence'
)
scenario('GR-G15-02 自报不影响实测', renderProgressGate, () => timing(80), 'G15/STALL-OK', 'pass')
function colorAreas(missing = false) {
  const f = fx('region-colors/must-pass/not-judged.json')
  const sampleRegions = ['a', 'b', 'c'].map((id) => ({ ...f.judgeable, id }))
  if (missing) sampleRegions.push({ ...f.region, expect: { kind: 'notJudged' } })
  return {
    plan: plan({ components: [instance()] }),
    manifestSet: manifests({ acceptance: { colorDeviation: { sampleRegions } } }),
    regionStats: sampleRegions.map((r) => ({
      key: JSON.stringify(['a', r.id]),
      worstRatio: 0,
      worstFrame: 0,
      framesJudged: 24,
      meanDelta: 0
    }))
  }
}
scenario('GT-G20-07 缺免判理由', regionColorsGate, () => colorAreas(true), 'G20/COL-NOTJUDGED-MISSING')
scenario('GR-G20-01 三区均匹配', regionColorsGate, () => colorAreas(), 'G20/COL-OK', 'pass')
scenario(
  'GT-G31-06 缺阈值时禁止标为合格',
  deliveryEvidenceGate,
  () => ({
    fingerprint: { status: 'qualified' },
    priorVerdicts: [{ gateId: 'G20', ruleId: 'G20/COL-KIND-UNSUPPORTED', status: 'needs-threshold' }]
  }),
  'G31/DELIVER-NEEDS-EVIDENCE'
)
test('GT-G31-07 强制放行缺证据的运行只可标未验证', async () => {
  const vs = await deliveryEvidenceGate.run(
    base({
      fingerprint: { status: 'unverified' },
      priorVerdicts: [{ gateId: 'G12', ruleId: 'G12/META-MISSING', status: 'needs-evidence' }],
      overrides: { forced: [{ gateId: 'G31', operator: 'test', reason: 'test' }], waivers: [], envDrift: false }
    })
  )
  assert.ok(
    vs.some((v) => v.ruleId === 'G31/DELIVER-FORCED-UNVERIFIED' && String(v.current).includes('unverified')),
    JSON.stringify(vs)
  )
})

scenario(
  'GT-G10-03 非预设缩放',
  resourceBudgetGate,
  () => ({ plan: plan({ outputWidth: 1000, outputHeight: 1000 }), workDir: workDirWithSeed('size') }),
  'G10/SCALE-RESOLUTION'
)
scenario(
  'GR-G10-03 原尺寸非预设允许',
  resourceBudgetGate,
  () => ({
    plan: plan({ compositionWidth: 1000, compositionHeight: 1000, outputWidth: 1000, outputHeight: 1000 }),
    workDir: workDirWithSeed('size-ok')
  }),
  'G10/SCALE-OK',
  'pass'
)
test('GT-G07-04 宿主 lint 捕获不确定随机源', async () => {
  const html = fx('host-lint/must-pass/page.html').html.replace(
    '</body>',
    '<script>document.body.style.opacity=String(Math.random())</script></body>'
  )
  const workDir = workDirWithSeed('det-random', html, { 'a.wav': 'x' })
  const vs = await hostLintGate.run(base({ workDir }))
  assert.ok(
    vs.some((v) => v.ruleId === 'G7/LINT-ERROR' && v.status === 'block'),
    JSON.stringify(vs)
  )
})

test('GN-G11-12 WebGPU 在进程启动前拒绝', async () => {
  const dir = workDirWithSeed('unsupported-webgpu')
  await assert.rejects(
    renderFrames({} as never, plan(), {
      requiresWebGpu: true,
      workers: 1,
      envDrift: false,
      binPath: process.execPath,
      logPath: join(dir, 'log'),
      framesDir: join(dir, 'frames')
    }),
    (e) => e instanceof RefuseError && e.reason === 'G11/WEBGPU'
  )
  assert.equal(existsSync(join(dir, 'frames')), false)
})
test('GT-G10-04 首帧实测超预算终止子进程，保留帧与日志', async () => {
  const dir = workDirWithSeed('budget-stop')
  const logPath = join(dir, 'log')
  const result = await spawnHyperframes(
    [
      '-e',
      "const fs=require('node:fs');console.log('started');fs.writeFileSync('frame_000001.png',Buffer.alloc(64));setInterval(()=>{},1000)"
    ],
    {
      cwd: dir,
      binPath: process.execPath,
      framesDir: dir,
      logPath,
      stallGapMs: 4000,
      totalTimeoutMs: 5000,
      firstFrameBudget: { frames: 10, usableBytes: 512 }
    }
  )
  assert.equal(result.killed, 'disk-budget')
  assert.equal(result.signal, 'SIGTERM')
  assert.equal(readFileSync(join(dir, 'frame_000001.png')).length, 64)
  assert.match(readFileSync(logPath, 'utf8'), /started/)
})

test('GT-G04-METADATA 直接子节点上下限、时长与缓动声明', async () => {
  const check = async (fields: object) =>
    componentIntegrityGate.run(
      base({ ...loadedPlan([instance()]), manifestSet: new Map([['shot.x@1.0.0', manifestOf(fields)]]) })
    )
  for (const [key, fields] of [
    ['COMP-CHILDREN-COUNT', fx('component-integrity/must-fail/metadata.json')],
    ['TIMING', { timing: { durationFrames: 0 } }],
    ['TIMING-EASE', { timing: { ease: ['unknown'] } }]
  ] as const)
    assert.ok((await check(fields)).some((v) => v.ruleId === 'G4/' + key && v.status === 'block'))
  assert.ok((await check(fx('component-integrity/must-pass/metadata.json'))).every((v) => v.status === 'pass'))
})
test('GT-G14-SEED 种子声明冲突阻断，缺观测单独报告', async () => {
  const check = async (seedReads?: object[]) =>
    frameIntegrityGate.run(
      base({
        ...sizes(1920, 1080),
        plan: plan({ components: [instance()], outputWidth: 1920, outputHeight: 1080 }),
        manifestSet: new Map([['shot.x@1.0.0', manifestOf({ randomness: { usesSeed: false } })]]),
        seedReads
      })
    )
  const rule = 'G14/FRM-DETERMINISM'
  assert.ok(
    (await check(fx('frame-integrity/must-fail/seed.json'))).some((v) => v.ruleId === rule && v.status === 'block')
  )
  assert.ok((await check()).some((v) => v.ruleId === rule && v.status === 'needs-evidence'))
  assert.ok(!(await check(fx('frame-integrity/must-pass/seed.json'))).some((v) => v.ruleId === rule))
})

test('UT-FIX-01 宿主真实 trace 与构造错误分别验证', () => {
  const f = fx('render-log/positive-log.json')
  assert.equal(
    f.version,
    JSON.parse(readFileSync('package-lock.json', 'utf8')).packages['node_modules/hyperframes'].version
  )
  const path = join(workDirWithSeed('positive-trace'), 'positive.log')
  writeFileSync(path, f.captured.join('\n'))
  assert.equal(parseRenderMeta(path)[0]?.phase, 'pipeline')
  assert.deepEqual(
    scanLogPatterns(f.syntheticErrors.join('\n'), path).map((h) => h.pattern),
    DENY_LOG_PATTERNS
  )
})

test('GT-G04-MAX 直接子节点超限并附加所属组件的修复说明', async () => {
  const parent = instance()
  const ctx = base({
    ...loadedPlan([parent, { ...parent, instancePath: 'a/b', parent: 'a' }]),
    manifestSet: manifests({
      children: { max: 0, allowedGranularity: ['shot'] },
      failureHints: { G4: 'check the child list' }
    })
  })
  const hit = (await componentIntegrityGate.run(ctx)).find((v) => v.ruleId === 'G4/COMP-CHILDREN-COUNT')
  assert.ok(hit)
  assert.equal(hit.status, 'block')
  assert.match(applyFailureHint(ctx, hit).remediation ?? '', /check the child list/)
})
test('GT-G31-EMPTY SDK 发布审计不能用空计划掩盖跳过的开发检查', async () => {
  const c = compRoot('publication-empty', manifestOf(), 'export default {}')
  const vs = await auditPublication(
    base({
      root: c.dir,
      plan: plan({ gates: [] }),
      componentDirs: { 'shot.x': c.comp },
      manifestSet: manifests(),
      publish: samplePublish(c.dir)
    })
  )
  assert.ok(
    vs.some((v) => v.ruleId === 'G31/DELIVER-GATE-SKIP' && v.status === 'block'),
    JSON.stringify(vs.map((v) => v.ruleId))
  )
  assert.deepEqual(
    vs.filter((v) => v.ruleId.endsWith('/GATE-CRASH')),
    []
  )
})
