import { fileURLToPath } from 'node:url'
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, readdirSync, existsSync, mkdirSync, writeFileSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { createHash } from 'node:crypto'
import { DEFAULT_THRESHOLDS, PLAN_VERSION, SDK_VERSION, manifestKey } from '@framegantry/schema'
import type { RenderPlan, GateVerdict, ComponentManifest } from '@framegantry/schema'
import type { GateContext } from '@framegantry/gates'
import { g02 } from '@framegantry/gates/pre/g02-slot'
import { g03 } from '@framegantry/gates/pre/g03-theme'
import { g04 } from '@framegantry/gates/pre/g04-comp'
import { g05 } from '@framegantry/gates/pre/g05-asset'
import { g07 } from '@framegantry/gates/pre/g07-lint'
import { g09 } from '@framegantry/gates/pre/g09-refs'
import { g10 } from '@framegantry/gates/pre/g10-scale'
import { g11c } from '@framegantry/gates/pre/g11c-argv'
import { g08 } from '@framegantry/gates/probe/g08-ready'
import { g12 } from '@framegantry/gates/mid/g12-exit'
import { g14 } from '@framegantry/gates/mid/g14-frames'
import { g15 } from '@framegantry/gates/mid/g15-stall'
import { g19 } from '@framegantry/gates/post/g19-cut'
import { g20 } from '@framegantry/gates/post/g20-color'
import { g24 } from '@framegantry/gates/post/g24-requests'
import { g31 } from '@framegantry/gates/publish/g31-deliver'
import { g17 } from '@framegantry/gates/post/g17-int'
import { g21 } from '@framegantry/gates/post/g21-audio'
import { g23 } from '@framegantry/gates/post/g23-attr'
import { g3b } from '@framegantry/gates/mid/g03b-guard'
import { g25 } from '@framegantry/gates/publish/g25-publish'
import { g29 } from '@framegantry/gates/publish/g29-theme-audit'
import { g30 } from '@framegantry/gates/publish/g30-version'
import { g27 } from '@framegantry/gates/publish/g27-deps'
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
    manifestVersion: '1.0.0',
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

test('GT-G02-01 超长槽位 → block（tests/fixtures/gates/g02/must-fail）', () => {
  const f = fx('g02/must-fail/overlong.json')
  const m = manifestOf({ inputs: f.inputs })
  const vs = g02.run(
    base({
      plan: plan({ components: [{ id: 'shot.x', version: '1.0.0', instancePath: 'a' }] }),
      manifestSet: new Map([[manifestKey('shot.x', '1.0.0'), m]]),
      slotsByPath: { a: f.slots }
    })
  ) as GateVerdict[]
  assert.ok(blocked(vs))
})
test('GR-G02-01 合法槽位 → pass', () => {
  const f = fx('g02/must-pass/ok.json')
  const m = manifestOf({ inputs: f.inputs })
  const vs = g02.run(
    base({
      plan: plan({ components: [{ id: 'shot.x', version: '1.0.0', instancePath: 'a' }] }),
      manifestSet: new Map([[manifestKey('shot.x', '1.0.0'), m]]),
      slotsByPath: { a: f.slots }
    })
  ) as GateVerdict[]
  assert.ok(clean(vs))
})

test('GT-G03-03 override 新增 token → block（tests/fixtures/gates/g03/must-fail）', () => {
  const f = fx('g03/must-fail/new-token.json')
  const vs = g03.run(
    base({ project: { ...base().project, theme: { base: f.themeId, overrides: f.overrides } } })
  ) as GateVerdict[]
  assert.ok(blocked(vs))
})
test('GR-G03-01 合法 override + consumes → pass', () => {
  const f = fx('g03/must-pass/ok.json')
  const m = manifestOf({ themeTokens: { consumes: f.consumes } })
  const vs = g03.run(
    base({
      project: { ...base().project, theme: { base: f.themeId, overrides: f.overrides } },
      plan: plan({ components: [{ id: 'shot.x', version: '1.0.0' }] }),
      manifestSet: new Map([[manifestKey('shot.x', '1.0.0'), m]])
    })
  ) as GateVerdict[]
  assert.ok(clean(vs))
})

test('GT-G04-02 子区间越界 → block（tests/fixtures/gates/g04/must-fail）', () => {
  const f = fx('g04/must-fail/child-outside-parent.json')
  const m = manifestOf({ children: { allowedGranularity: ['shot'] } })
  const set = new Map([['shot.x@1.0.0', m]])
  const vs = g04.run(base({ plan: plan({ components: f.components }), manifestSet: set })) as GateVerdict[]
  assert.ok(blocked(vs))
})
test('GR-G04-01 合法单实例 → pass', () => {
  const f = fx('g04/must-pass/ok.json')
  const vs = g04.run(
    base({ plan: plan({ components: f.components }), manifestSet: new Map([['shot.x@1.0.0', manifestOf()]]) })
  ) as GateVerdict[]
  assert.ok(clean(vs))
})

test('GT-G05-02 资产 sha 不符 → block（tests/fixtures/gates/g05/must-fail）', () => {
  const f = fx('g05/must-fail/bad-hash.json')
  const dir = workDirWithSeed('g05-fail', undefined, { 'asset.txt': f.content })
  const m = manifestOf({ assets: [f.declared] })
  const vs = g05.run(
    base({
      plan: plan({ components: [{ id: 'shot.x', version: '1.0.0' }] }),
      manifestSet: new Map([['shot.x@1.0.0', m]]),
      componentDirs: { 'shot.x': dir }
    })
  ) as GateVerdict[]
  assert.ok(blocked(vs))
})
test('GR-G05-01 资产 sha 与字节一致 → pass', () => {
  const f = fx('g05/must-pass/ok.json')
  const dir = workDirWithSeed('g05-pass', undefined, { 'asset.txt': f.content })
  const m = manifestOf({ assets: [{ ...f.declared, sha256: sha(f.content) }] })
  const vs = g05.run(
    base({
      plan: plan({ components: [{ id: 'shot.x', version: '1.0.0' }] }),
      manifestSet: new Map([['shot.x@1.0.0', m]]),
      componentDirs: { 'shot.x': dir }
    })
  ) as GateVerdict[]
  assert.ok(clean(vs))
})

test('GT-G07-01 lint error（audio 缺 id/data-start）→ block（tests/fixtures/gates/g07/must-fail）', () => {
  const f = fx('g07/must-fail/page.html')
  const dir = workDirWithSeed('g07-fail', f.html, { 'a.wav': 'x' })
  const vs = g07.run(base({ workDir: dir })) as GateVerdict[]
  assert.ok(blocked(vs))
})
test('GR-G07-01 干净页面 → pass', () => {
  const f = fx('g07/must-pass/page.html')
  const dir = workDirWithSeed('g07-pass', f.html, { 'a.wav': 'x' })
  const vs = g07.run(base({ workDir: dir })) as GateVerdict[]
  assert.ok(clean(vs), JSON.stringify(vs))
})

test('GT-G08-06 字体 checkOk=false → block（tests/fixtures/gates/g08/must-fail）', () => {
  const f = fx('g08/must-fail/font-fallback.json')
  const vs = g08.run(base({ probe: { capturedAt: 'x', chromeVersion: '158.0.8127.88', ...f } })) as GateVerdict[]
  assert.ok(blocked(vs))
})
test('GR-G08-01 全部就绪 → pass', () => {
  const f = fx('g08/must-pass/ok.json')
  const vs = g08.run(base({ probe: { capturedAt: 'x', chromeVersion: '158.0.8127.88', ...f } })) as GateVerdict[]
  assert.ok(clean(vs))
})

test('GT-G09-03 未声明引用 → block（tests/fixtures/gates/g09/must-fail）', () => {
  const f = fx('g09/must-fail/undeclared.html')
  const dir = workDirWithSeed('g09-fail', f.html)
  const vs = g09.run(base({ workDir: dir, plan: plan({ assets: [] }) })) as GateVerdict[]
  assert.ok(blocked(vs))
})
test('GR-G09-01 仅宿主注入引用 → pass', () => {
  const f = fx('g09/must-pass/host-injected.html')
  const dir = workDirWithSeed('g09-pass', f.html)
  const vs = g09.run(base({ workDir: dir, plan: plan({ assets: [] }) })) as GateVerdict[]
  assert.ok(clean(vs), JSON.stringify(vs))
})

test('GT-G10-01 像素预算超限 → block（tests/fixtures/gates/g10/must-fail）', () => {
  const f = fx('g10/must-fail/pixels.json')
  const vs = g10.run(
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
  const f = fx('g10/must-pass/ok.json')
  const vs = g10.run(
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

test('GT-G11-10 缺 --debug → block（tests/fixtures/gates/g11/must-fail）', () => {
  const f = fx('g11/must-fail/missing-debug.json')
  const vs = g11c.run(base({ stage: 'B', argv: f.argv })) as GateVerdict[]
  assert.ok(blocked(vs))
})
test('GR-G11-01 必需开关齐全 → pass', () => {
  const f = fx('g11/must-pass/ok.json')
  const vs = g11c.run(base({ stage: 'B', argv: f.argv })) as GateVerdict[]
  assert.ok(clean(vs))
})

test('GT-G12-01 exit 1 → block（tests/fixtures/gates/g12/must-fail）', () => {
  const f = fx('g12/must-fail/exit-1.json')
  const vs = g12.run(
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
  const f = fx('g12/must-pass/ok.json')
  const vs = g12.run(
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

test('GT-G14-01 帧数不足 → block（tests/fixtures/gates/g14/must-fail）', () => {
  const f = fx('g14/must-fail/short.json')
  const frames = {
    dir: '/tmp',
    count: f.frames,
    sizes: [],
    naming: { pattern: 'frame_%06d.png', first: 1, last: f.frames, gaps: [] }
  }
  const vs = g14.run(
    base({
      stage: 'M',
      plan: plan({ durationFrames: f.durationFrames, outputWidth: f.width, outputHeight: f.height }),
      frameStage: { frames, renderLog: { path: '/tmp/l', patterns: [] }, exitCode: 0, signal: null, killed: null }
    })
  ) as GateVerdict[]
  assert.ok(blocked(vs))
})
test('GR-G14-01 帧数与尺寸正确 → pass', () => {
  const f = fx('g14/must-pass/ok.json')
  const frames = {
    dir: '/tmp',
    count: f.frames,
    sizes: [{ frame: 1, width: f.width, height: f.height }],
    naming: { pattern: 'frame_%06d.png', first: 1, last: f.frames, gaps: [] }
  }
  const vs = g14.run(
    base({
      stage: 'M',
      plan: plan({ durationFrames: f.durationFrames, outputWidth: f.width, outputHeight: f.height }),
      frameStage: { frames, renderLog: { path: '/tmp/l', patterns: [] }, exitCode: 0, signal: null, killed: null }
    })
  ) as GateVerdict[]
  assert.ok(clean(vs), JSON.stringify(vs))
})

test('GT-G15-01 mtime 间隔 50s → block（tests/fixtures/gates/g15/must-fail）', () => {
  const f = fx('g15/must-fail/stall.json')
  const vs = g15.run(
    base({
      stage: 'M',
      frameStage: {
        frames: { count: 3 },
        killed: null,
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
test('GR-G15-01 正常间隔 → pass', () => {
  const f = fx('g15/must-pass/ok.json')
  const vs = g15.run(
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

test('GT-G19-01 声明了切点但没观测到 → block（tests/fixtures/gates/g19/must-fail）', () => {
  const f = fx('g19/must-fail/missing-cut.json')
  const stats = Array.from({ length: f.durationFrames }, (_, i) => ({
    frame: i,
    width: 8,
    height: 8,
    pixelSha256: 'p' + i,
    meanLuma: 20,
    diffPrev: f.diffAt.includes(i) ? 0.4 : 0.01
  }))
  const vs = g19.run(
    base({ stage: 'P', plan: plan({ durationFrames: f.durationFrames, cuts: f.cuts }), frameStats: stats })
  ) as GateVerdict[]
  assert.ok(blocked(vs))
})
test('GR-G19-01 切点与声明一致 → pass', () => {
  const f = fx('g19/must-pass/ok.json')
  const stats = Array.from({ length: f.durationFrames }, (_, i) => ({
    frame: i,
    width: 8,
    height: 8,
    pixelSha256: 'p' + i,
    meanLuma: 20,
    diffPrev: f.diffAt.includes(i) ? 0.4 : 0.01
  }))
  const vs = g19.run(
    base({ stage: 'P', plan: plan({ durationFrames: f.durationFrames, cuts: f.cuts }), frameStats: stats })
  ) as GateVerdict[]
  assert.ok(clean(vs), JSON.stringify(vs))
})

test('GT-G20-05 采样区缺 expect → block（tests/fixtures/gates/g20/must-fail）', () => {
  const f = fx('g20/must-fail/no-expect.json')
  const m = manifestOf({ acceptance: { colorDeviation: { sampleRegions: [f.region] } } })
  const vs = g20.run(
    base({
      stage: 'P',
      plan: plan({ components: [{ id: 'shot.x', version: '1.0.0' }] }),
      manifestSet: new Map([['shot.x@1.0.0', m]]),
      frameStats: [{ frame: 0, width: 8, height: 8, pixelSha256: 'p', meanLuma: 20, diffPrev: 0 }]
    })
  ) as GateVerdict[]
  assert.ok(blocked(vs))
})
test('GR-G20-02 notJudged 合规 + 一个可判区 → pass（§10.4 至少一个可判区）', () => {
  const f = fx('g20/must-pass/not-judged.json')
  const m = manifestOf({ acceptance: { colorDeviation: { sampleRegions: [f.region, f.judgeable] } } })
  const vs = g20.run(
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
  const f = fx('g20/must-fail/all-not-judged.json')
  const m = manifestOf({ acceptance: { colorDeviation: { sampleRegions: f.regions } } })
  const vs = g20.run(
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

test('SIL-06-b 访问日志不可读 → needs-evidence（tests/fixtures/gates/g24/must-fail）', () => {
  const f = fx('g24/must-fail/unreadable.json')
  const vs = g24.run(
    base({ stage: 'P', frameStage: { requestsAvailable: f.requestsAvailable, requests: f.requests } })
  ) as GateVerdict[]
  assert.deepEqual(statuses(vs), ['needs-evidence'])
})
test('GR-G24-01 只有 favicon 请求 → pass', () => {
  const f = fx('g24/must-pass/favicon-only.json')
  const vs = g24.run(
    base({ stage: 'P', frameStage: { requestsAvailable: f.requestsAvailable, requests: f.requests } })
  ) as GateVerdict[]
  assert.ok(clean(vs), JSON.stringify(vs))
})

test('GT-G31-01 跳门 → block（tests/fixtures/gates/g31/must-fail）', () => {
  const f = fx('g31/must-fail/skip.json')
  const vs = g31.run(
    base({
      stage: 'PUB',
      plan: plan({ gates: f.planGates }),
      priorVerdicts: f.executed.map((g: string) => ({ gateId: g, ruleId: g + '/A', status: 'pass' })),
      skippedByBlock: f.skippedByBlock
    })
  ) as GateVerdict[]
  assert.ok(blocked(vs))
})
test('GR-G31-02 全部门执行且无非 pass → pass', () => {
  const f = fx('g31/must-pass/ok.json')
  const vs = g31.run(
    base({
      stage: 'PUB',
      plan: plan({ gates: f.planGates }),
      priorVerdicts: f.executed.map((g: string) => ({ gateId: g, ruleId: g + '/A', status: 'pass' })),
      skippedByBlock: f.skippedByBlock
    })
  ) as GateVerdict[]
  assert.ok(clean(vs), JSON.stringify(vs))
})

test('GT-G17-08 色彩元数据不符 → block（tests/fixtures/gates/g17/must-fail）', () => {
  const f = fx('g17/must-fail/color-space.json')
  const vs = g17.run(
    base({
      stage: 'P',
      plan: plan({ encodeSpec: f.spec, durationFrames: 24, fps: 24 }),
      media: { path: 'out.mp4', probe: f.probe, audio: null }
    })
  ) as GateVerdict[]
  assert.ok(blocked(vs), JSON.stringify(vs))
})
test('GR-G17-01 八项全等 → pass', () => {
  const f = fx('g17/must-pass/ok.json')
  const vs = g17.run(
    base({
      stage: 'P',
      plan: plan({ encodeSpec: f.spec, durationFrames: 24, fps: 24 }),
      media: { path: 'out.mp4', probe: f.probe, audio: null }
    })
  ) as GateVerdict[]
  assert.ok(clean(vs), JSON.stringify(vs))
})

test('GT-G21-01 LUFS 偏离目标 → block（tests/fixtures/gates/g21/must-fail）', () => {
  const f = fx('g21/must-fail/lufs-off.json')
  const p = plan({
    encodeSpec: { streamLayout: 'video+audio' } as never,
    thresholds: { ...DEFAULT_THRESHOLDS, lufs: f.target.lufs, truePeakDbtp: f.target.truePeakDbtp }
  })
  const vs = g21.run(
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
  const f = fx('g21/must-pass/ok.json')
  const p = plan({
    encodeSpec: { streamLayout: 'video+audio' } as never,
    thresholds: { ...DEFAULT_THRESHOLDS, lufs: f.target.lufs, truePeakDbtp: f.target.truePeakDbtp }
  })
  const vs = g21.run(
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
test('GT-G17-03 帧率不符 → block（tests/fixtures/gates/g17/must-fail/fps-mismatch.json）', () => {
  const f = fx('g17/must-fail/fps-mismatch.json')
  const vs = g17.run(
    base({
      stage: 'P',
      plan: plan({ encodeSpec: f.spec, durationFrames: 24, fps: 24 }),
      media: { path: 'out.mp4', probe: f.probe, audio: null }
    })
  ) as GateVerdict[]
  assert.ok(blocked(vs), JSON.stringify(vs))
})

test('GR-G21-02 声明过的静音段不误伤 → 不 block（tests/fixtures/gates/g21/must-pass/declared-silence.json）', () => {
  const f = fx('g21/must-pass/declared-silence.json')
  const p = plan({
    encodeSpec: { streamLayout: 'video+audio' } as never,
    thresholds: { ...DEFAULT_THRESHOLDS, lufs: f.target.lufs, truePeakDbtp: f.target.truePeakDbtp }
  })
  const proj = {
    ...base().project,
    thresholds: p.thresholds,
    audio: [{ id: 'a', src: 'a.wav', startSeconds: 0, durationSeconds: 1, silentSegments: f.declaredSilence }]
  }
  const vs = g21.run(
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
  const f = fx('g21/must-fail/silent-source.json')
  const p = plan({
    encodeSpec: { streamLayout: 'video+audio' } as never,
    thresholds: { ...DEFAULT_THRESHOLDS, lufs: f.target.lufs, truePeakDbtp: f.target.truePeakDbtp }
  })
  const proj = {
    ...base().project,
    thresholds: p.thresholds,
    audio: [{ id: 'a', src: 'a.wav', startSeconds: 0, durationSeconds: 1 }]
  }
  const vs = g21.run(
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
  const f = fx('g21/must-fail/no-target.json')
  const p = plan({
    encodeSpec: { streamLayout: 'video+audio' } as never,
    thresholds: { ...DEFAULT_THRESHOLDS, lufs: null, truePeakDbtp: null }
  })
  const vs = g21.run(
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

test('GT-G23-01 失败规则无 objectRef → block（tests/fixtures/gates/g23/must-fail）', () => {
  const f = fx('g23/must-fail/unattributed.json')
  const vs = g23.run(
    base({
      stage: 'P',
      plan: attrPlan(),
      report: { status: 'fail', rules: f.rules, toolVersions: {}, thresholdSource: [], gateStatus: 'block' }
    })
  ) as GateVerdict[]
  assert.ok(blocked(vs), JSON.stringify(vs))
})
test('GR-G23-01 失败规则带组件 + frameRange → pass', () => {
  const f = fx('g23/must-pass/ok.json')
  const vs = g23.run(
    base({
      stage: 'P',
      plan: attrPlan(),
      report: { status: 'fail', rules: f.rules, toolVersions: {}, thresholdSource: [], gateStatus: 'block' }
    })
  ) as GateVerdict[]
  assert.ok(clean(vs), JSON.stringify(vs))
})

test('GT-G03-08 越权读主题 token → block（tests/fixtures/gates/g03b/must-fail）', () => {
  const f = fx('g03b/must-fail/unauthorized-read.json')
  const vs = g3b.run(base({ stage: 'M', themeViolations: f.violations })) as GateVerdict[]
  assert.ok(blocked(vs), JSON.stringify(vs))
})
test('GR-G03-03 无越权读 → pass；无观测 → needs-evidence', () => {
  const f = fx('g03b/must-pass/ok.json')
  const ok = g3b.run(base({ stage: 'M', themeViolations: f.violations })) as GateVerdict[]
  assert.ok(clean(ok), JSON.stringify(ok))
  const unobserved = g3b.run(base({ stage: 'M' })) as GateVerdict[]
  assert.deepEqual(statuses(unobserved), ['needs-evidence'])
})

/** §4.7 步骤 3 的机械核对：每道已实现的门都必须有 must-fail 与 must-pass 两侧。 */
test('UT-FIX-06 已实现门禁的两侧夹具齐全（缺一即失败）', () => {
  const implemented = [
    'g01',
    'g02',
    'g03',
    'g03b',
    'g04',
    'g05',
    'g06',
    'g07',
    'g08',
    'g09',
    'g10',
    'g11',
    'g12',
    'g14',
    'g15',
    'g17',
    'g18',
    'g19',
    'g20',
    'g21',
    'g22',
    'g23',
    'g24',
    'g25',
    'g27',
    'g29',
    'g30',
    'g31'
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

// ───────── 已退役的门（G22 复现比对 / G24 请求白名单）：实现与夹具保留，仅作历史能力 ─────────
// 2026-12-08 裁决：二者退出交付链路（不参与任何交付裁决），下面这些用例只验证退役后的实现本身；
// 真实 full 链路不再产生 G22/G24 裁决（见 tests/gates/phaseC-wiring.test.ts 的 G24-RETIRED）。

// ────────────────────────── Phase E 新增门：G30 ──────────────────────────

test('GR-G30-01 契约快照/版本号/文档三处一致 → pass（tests/fixtures/gates/g30/must-pass）', () => {
  const f = fx('g30/must-pass/ok.json')
  const vs = g30.run(
    base({ stage: 'PUB', plan: plan({ planVersion: f.planVersion, sdkVersion: f.sdkVersion }) })
  ) as GateVerdict[]
  assert.ok(clean(vs), JSON.stringify(vs))
  assert.ok(vs.some((v) => v.ruleId === 'G30/PUB-OK'))
})

test('GT-G30-01 冻结快照里有当前代码已删掉的字段 → block（must-fail/contract-break）', () => {
  const vs = g30.run(
    base({
      stage: 'PUB',
      plan: plan({ planVersion: PLAN_VERSION, sdkVersion: SDK_VERSION }),
      root: join(root, 'tests/fixtures/gates/g30/must-fail/contract-break')
    })
  ) as GateVerdict[]
  assert.ok(
    vs.some((v) => v.ruleId === 'G30/PUB-VERSION-BREAK' && v.status === 'block'),
    JSON.stringify(vs)
  )
})

test('GT-G30-02 有版本线迁移但没有迁移说明 → block（must-fail/migration-gap）', () => {
  const vs = g30.run(
    base({
      stage: 'PUB',
      plan: plan({ planVersion: PLAN_VERSION, sdkVersion: SDK_VERSION }),
      root: join(root, 'tests/fixtures/gates/g30/must-fail/migration-gap')
    })
  ) as GateVerdict[]
  assert.ok(
    vs.some((v) => v.ruleId === 'G30/PUB-MIGRATION-MISSING' && v.status === 'block'),
    JSON.stringify(vs)
  )
})

test('GT-G30-02b plan 声明了旧 planVersion → block（must-fail/plan-version.json）', () => {
  const f = fx('g30/must-fail/plan-version.json')
  const vs = g30.run(
    base({ stage: 'PUB', plan: plan({ planVersion: f.planVersion, sdkVersion: PLAN_VERSION }) })
  ) as GateVerdict[]
  assert.ok(
    vs.some((v) => v.ruleId === 'G30/PUB-PLAN-UNSUPPORTED' && v.status === 'block'),
    JSON.stringify(vs)
  )
})

// ────────────────────────── Phase C 新增门：G25 / G29 ──────────────────────────

const tokensFor = {
  'color.surface': '#0f172a',
  'color.text': '#e2e8f0',
  'color.accent': '#38bdf8',
  'type.family.body': 'sans-serif'
}

test('GT-G24-01b 严格模式下未声明本地请求 → block（tests/fixtures/gates/g24/must-fail）', () => {
  const f = fx('g24/must-fail/undeclared-strict.json')
  const vs = g24.run(
    base({
      stage: 'P',
      requests: { available: f.available, server: f.server },
      overrides: { forced: [], waivers: [], envDrift: false, strictIsolation: f.strictIsolation }
    })
  ) as GateVerdict[]
  assert.ok(blocked(vs))
})

test('GT-G24-02 外网请求 → block（tests/fixtures/gates/g24/must-fail）', () => {
  const f = fx('g24/must-fail/external.json')
  const vs = g24.run(base({ stage: 'P', requests: { available: f.available, server: f.server } })) as GateVerdict[]
  assert.ok(blocked(vs))
})

test('GR-G24-02 manifest 声明的资产 → pass（tests/fixtures/gates/g24/must-pass）', () => {
  const f = fx('g24/must-pass/declared.json')
  const m = manifestOf({
    assets: f.declaredAssets.map((a: any) => ({ ...a, sha256: sha('x'), bytes: 1, required: true }))
  })
  const vs = g24.run(
    base({
      stage: 'P',
      manifestSet: new Map([['shot.x@1.0.0', m]]),
      requests: { available: f.available, server: f.server },
      overrides: { forced: [], waivers: [], envDrift: false, strictIsolation: true }
    })
  ) as GateVerdict[]
  assert.ok(clean(vs), JSON.stringify(vs))
})

test('GT-G24-03 components/shared/ 被引用 → 合法（tests/fixtures/gates/g24/must-pass）', () => {
  const f = fx('g24/must-pass/shared.json')
  const vs = g24.run(
    base({
      stage: 'P',
      requests: { available: f.available, server: f.server },
      overrides: { forced: [], waivers: [], envDrift: false, strictIsolation: true }
    })
  ) as GateVerdict[]
  assert.ok(clean(vs), JSON.stringify(vs))
})

function compRoot(name: string, manifest: any, src: string, opts: { index?: 'good' | 'none' } = {}) {
  const dir = join(root, 'out/gates/two-sided', name)
  rmSync(dir, { recursive: true, force: true })
  const d = join(dir, 'src/components/shots/x')
  mkdirSync(join(d, 'src'), { recursive: true })
  writeFileSync(join(d, 'manifest.json'), JSON.stringify(manifest))
  writeFileSync(join(d, 'src/index.ts'), src)
  if (opts.index !== 'none') {
    const idx = buildRegistryIndex(dir, '2026-12-08T00:00:00.000Z')
    mkdirSync(join(dir, 'src/components/registry'), { recursive: true })
    writeFileSync(join(dir, 'src/components/registry/index.json'), JSON.stringify(idx))
  }
  return { dir, comp: d }
}

const publishReady = {
  baseline: { available: true, ref: 'main', diffFiles: ['src/components/shots/x/src/index.ts'] },
  contractTests: [
    {
      componentId: 'shot.x',
      version: '1.0.0',
      runs: [
        { theme: 'dark-grid', subject: 'a', passed: true },
        { theme: 'light-editorial', subject: 'a', passed: true },
        { theme: 'dark-grid', subject: 'b', passed: true },
        { theme: 'light-editorial', subject: 'b', passed: true }
      ]
    }
  ],
  bundleInputs: { 'shot.x@1.0.0': ['src/components/shots/x/src/index.ts'] }
}

test('GT-G25-01 字段无消费方 → block（tests/fixtures/gates/g25/must-fail）', () => {
  const f = fx('g25/must-fail/no-consumer.json')
  const m = manifestOf(f.manifestPatch)
  const c = compRoot('g25-fail', m, 'export default {}')
  const vs = g25.run(
    base({
      stage: 'PUB',
      plan: plan({ gates: ['G25'], sdkVersion: '0.1.0' }),
      manifestSet: new Map([['shot.x@1.0.0', m]]),
      root: c.dir,
      componentDirs: { 'shot.x': c.comp },
      publish: publishReady
    })
  ) as GateVerdict[]
  assert.ok(blocked(vs), JSON.stringify(vs))
})

test('GR-G25-01 合法组件入库 → pass（tests/fixtures/gates/g25/must-pass）', () => {
  const f = fx('g25/must-pass/ok.json')
  const m = manifestOf(f.manifestPatch)
  const c = compRoot('g25-pass', m, 'export default {}')
  const vs = g25.run(
    base({
      stage: 'PUB',
      plan: plan({ gates: ['G25'], sdkVersion: '0.1.0' }),
      manifestSet: new Map([['shot.x@1.0.0', m]]),
      root: c.dir,
      componentDirs: { 'shot.x': c.comp },
      publish: publishReady
    })
  ) as GateVerdict[]
  assert.ok(clean(vs), JSON.stringify(vs))
})

test('GT-G29-01 库内字面色值 → block（tests/fixtures/gates/g29/must-fail）', () => {
  const f = fx('g29/must-fail/literal.json')
  const c = compRoot('g29-fail', manifestOf(), f.src)
  const vs = g29.run(
    base({
      stage: 'PUB',
      plan: plan({ gates: ['G29'], sdkVersion: '0.1.0' }),
      root: c.dir,
      rawCalls: [],
      artifact: { themeResolved: { id: 'dark-grid', tokens: tokensFor } }
    })
  ) as GateVerdict[]
  assert.ok(blocked(vs), JSON.stringify(vs))
})

test('GR-G29-01 只读 token 的源码 → pass（tests/fixtures/gates/g29/must-pass）', () => {
  const f = fx('g29/must-pass/clean.json')
  const c = compRoot('g29-pass', manifestOf(), f.src)
  const vs = g29.run(
    base({
      stage: 'PUB',
      plan: plan({ gates: ['G29'], sdkVersion: '0.1.0' }),
      root: c.dir,
      rawCalls: [],
      artifact: { themeResolved: { id: 'dark-grid', tokens: tokensFor } }
    })
  ) as GateVerdict[]
  assert.ok(clean(vs), JSON.stringify(vs))
})

test('GT-G27-01 有 diff 无报告 → block（tests/fixtures/gates/g27/must-fail）', () => {
  const f = fx('g27/must-fail/lockfile-no-report.json')
  const vs = g27.run(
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

test('GR-G27-02 报告四类齐全 → pass（tests/fixtures/gates/g27/must-pass）', () => {
  const f = fx('g27/must-pass/complete.json')
  const vs = g27.run(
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
