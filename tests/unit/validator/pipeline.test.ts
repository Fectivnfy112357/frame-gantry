import { fileURLToPath } from 'node:url'
import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdirSync, rmSync, writeFileSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { PNG } from 'pngjs'
import { DEFAULT_THRESHOLDS, manifestKey } from '@framegantry/schema'
import type { RenderPlan, ComponentManifest, MediaProbe, AudioMeasurement } from '@framegantry/schema'
import { openFrameSource } from '@framegantry/validator'
import { regionColorsGate } from '@framegantry/gates/post/region-colors'
import { scanSequence, regionSampleKey } from '@framegantry/validator'
import { validateOutput } from '@framegantry/validator'
import { attributeFrame } from '@framegantry/validator'
import { selfError } from '@framegantry/validator'

const root = fileURLToPath(new URL('../../../', import.meta.url))
const colorThemeRoot = fileURLToPath(new URL('../../fixtures/gates/region-colors/theme-root/', import.meta.url))

function writeFrames(dir: string, n: number, colorAt: (i: number) => [number, number, number], w = 8, h = 8): string {
  rmSync(dir, { recursive: true, force: true })
  mkdirSync(dir, { recursive: true })
  const png = new PNG({ width: w, height: h })
  for (let i = 0; i < n; i++) {
    const [r, g, b] = colorAt(i)
    for (let p = 0; p < png.data.length; p += 4) {
      png.data[p] = r
      png.data[p + 1] = g
      png.data[p + 2] = b
      png.data[p + 3] = 255
    }
    writeFileSync(join(dir, 'frame_' + String(i + 1).padStart(6, '0') + '.png'), PNG.sync.write(png))
  }
  return dir
}

const manifest = (over: Partial<ComponentManifest> = {}): ComponentManifest =>
  ({
    manifestVersion: '1.2.0',
    id: 'shot.x',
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
    drawContract: { perFrameRender: false, awaitReady: true, deterministic: true },
    failureHints: {},
    ...over
  }) as ComponentManifest

const plan = (over: Record<string, unknown> = {}): RenderPlan =>
  ({
    planVersion: '0.2.0',
    sdkVersion: '0.1.0',
    fps: 24,
    compositionId: 'x',
    compositionWidth: 8,
    compositionHeight: 8,
    outputWidth: 8,
    outputHeight: 8,
    reproStrategy: 'self-compare',
    durationFrames: 12,
    seed: 7,
    components: [
      {
        id: 'shot.x',
        version: '1.0.0',
        granularity: 'shot',
        modality: 'dom',
        startFrame: 0,
        endFrame: 12,
        parent: null,
        instancePath: 'main',
        instanceSeed: 1,
        themeTokensUsed: [],
        manifestDigest: 'm',
        moduleDigest: 'b',
        acceptance: {},
        capabilities: { requiresWebGL: false, requiresThree: false, requiresPixi: false, perFrameRender: false },
        drawContract: { perFrameRender: true, awaitReady: true, deterministic: true }
      }
    ],
    cuts: [],
    expectedBlack: [],
    frameAttribution: {
      kind: 'ranges',
      ranges: [{ start: 0, end: 12, active: [{ id: 'shot.x', version: '1.0.0', depth: 1 }] }]
    },
    thresholds: DEFAULT_THRESHOLDS,
    assets: [],
    envRequirement: { requiresWebGL: false, requiresThree: false, requiresPixi: false, browserPathVar: 'none' },
    renderMode: 'standard',
    gates: [],
    encodeSpec: {
      codec: 'h264',
      pix_fmt: 'yuv420p',
      colorPrimaries: 'bt709',
      colorTransfer: 'bt709',
      colorMatrix: 'bt709',
      streamLayout: 'video'
    },
    envDrift: false,
    roundingLog: [],
    ...over
  }) as RenderPlan

const tools = {
  node: process.version,
  hyperframes: '0.10.17',
  chrome: '158.0.8127.88',
  ffmpeg: '8.0.1',
  ffprobe: '8.0.1'
}
const scanOf = (
  dir: string,
  regions?: Parameters<typeof scanSequence>[1] extends infer O ? (O extends { regions?: infer R } ? R : never) : never
) => scanSequence(openFrameSource(dir).consume(), regions ? { regions } : {})

test('INJ-DFR 死帧注入 → VAL-DFR-001 fail', () => {
  const dir = writeFrames(join(root, 'out/inj/dfr'), 12, () => [24, 24, 24])
  const scan = scanOf(dir)
  const rep = validateOutput({
    frames: scan.frames,
    regions: scan.regions,
    plan: plan(),
    manifests: new Map([[manifestKey('shot.x', '1.0.0'), manifest()]]),
    toolVersions: tools
  })
  assert.equal(rep.status, 'fail')
  assert.ok(rep.rules.some((r) => r.ruleId === 'VAL-DFR-001' && r.status === 'fail'))
})

test('INJ-BLK 黑场注入 → VAL-BLK-001 fail', () => {
  const dir = writeFrames(join(root, 'out/inj/blk'), 12, (i) => (i >= 4 && i <= 7 ? [0, 0, 0] : [40, 40, 40]))
  const scan = scanOf(dir)
  const rep = validateOutput({
    frames: scan.frames,
    regions: scan.regions,
    plan: plan(),
    manifests: new Map([[manifestKey('shot.x', '1.0.0'), manifest()]]),
    toolVersions: tools
  })
  assert.ok(rep.rules.some((r) => r.ruleId === 'VAL-BLK-001' && r.status === 'fail'))
})

test('INJ-CUT 切点错位注入 → VAL-CUT-003 fail', () => {
  const dir = writeFrames(join(root, 'out/inj/cut'), 12, (i) => (i < 8 ? [40, 40, 40] : [200, 200, 200]))
  const scan = scanOf(dir)
  const rep = validateOutput({
    frames: scan.frames,
    regions: scan.regions,
    plan: plan({ cuts: [{ frame: 4, kind: 'hard' }] }),
    manifests: new Map([[manifestKey('shot.x', '1.0.0'), manifest()]]),
    toolVersions: tools
  })
  assert.ok(
    rep.rules.some((r) => /^VAL-CUT-00[123]$/.test(r.ruleId) && r.status === 'fail'),
    JSON.stringify(rep.rules)
  )
})

test('INJ-COL 越界颜色注入 → VAL-COL-001 fail（solid 采样区逐帧取最差）', () => {
  const dir = writeFrames(join(root, 'out/inj/col'), 12, () => [255, 255, 255])
  const m = manifest({
    acceptance: {
      colorDeviation: {
        sampleRegions: [
          {
            id: 'r',
            frames: 'all',
            rect: { x: 0, y: 0, width: 4, height: 4 },
            expect: { kind: 'solid', token: 'color.surface' }
          }
        ]
      }
    }
  })
  const scan = scanOf(dir, [
    {
      key: JSON.stringify(['main', 'r']),
      rect: { x: 0, y: 0, width: 4, height: 4 },
      expectRgb: { r: 0, g: 0, b: 0 },
      maxDelta: 6,
      startFrame: 0,
      endFrame: 12
    }
  ])
  const rep = validateOutput({
    frames: scan.frames,
    regions: scan.regions,
    plan: plan(),
    manifests: new Map([[manifestKey('shot.x', '1.0.0'), m]]),
    toolVersions: tools
  })
  assert.ok(
    rep.rules.some((r) => r.ruleId === 'VAL-COL-001' && r.status === 'fail'),
    JSON.stringify(rep.rules)
  )
})

test('LEGAL-01 合法序列 + 媒体 + 复渲比对 → report pass，并含 toolVersions 与 thresholdSource', () => {
  const dir = writeFrames(join(root, 'out/inj/legal'), 12, (i) => [20 + i, 22 + i, 24 + i])
  const scan = scanOf(dir)
  const audio: AudioMeasurement = {
    source: 'decoded-final',
    integratedLufs: -16.1,
    truePeakDbtp: -1.5,
    silenceRatio: 0,
    silentRuns: [],
    sampleRate: 48000,
    channels: 1,
    durationSec: 0.5
  }
  const probe: MediaProbe = {
    format: { durationSec: 0.5, formatName: 'mov,mp4' },
    streams: [
      {
        index: 0,
        codecType: 'video',
        codecName: 'h264',
        width: 8,
        height: 8,
        nbFrames: 12,
        pixFmt: 'yuv420p',
        colorPrimaries: 'bt709',
        colorTransfer: 'bt709',
        colorSpace: 'bt709'
      },
      { index: 1, codecType: 'audio', codecName: 'aac', sampleRate: 48000, channels: 1 }
    ]
  }
  const hashes = scan.frames.map((f) => f.pixelSha256)
  const rep = validateOutput({
    frames: scan.frames,
    regions: scan.regions, // 「合法样例」= 项目显式给了 LUFS/TP 目标（D3 未裁时只能是 needs-threshold）
    plan: plan({
      encodeSpec: { ...plan().encodeSpec, streamLayout: 'video+audio' },
      durationFrames: 12,
      thresholds: { ...DEFAULT_THRESHOLDS, lufs: -16, truePeakDbtp: -1 }
    }),
    manifests: new Map([[manifestKey('shot.x', '1.0.0'), manifest()]]),
    media: { probe, audio, encodeSpec: { ...plan().encodeSpec, streamLayout: 'video+audio' } },
    rep: { firstHashes: hashes, secondHashes: hashes },
    toolVersions: tools,
    explicitThresholdKeys: ['lufs', 'truePeakDbtp']
  })
  assert.equal(rep.status, 'pass', JSON.stringify(rep.rules.filter((r) => r.status !== 'pass')))
  assert.equal(rep.toolVersions.ffmpeg, '8.0.1')
  assert.ok(rep.thresholdSource.length >= 10)
  assert.equal(rep.thresholdSource.find((t) => t.name === 'lufs')?.source, 'project', '显式给了目标就是 project 来源')
})

test('UT-VAL-01 帧源只能消费一次（二次消费抛 E_RESCAN）', () => {
  const dir = writeFrames(join(root, 'out/inj/rescan'), 2, () => [30, 30, 30])
  const src = openFrameSource(dir)
  src.consume()
  assert.throws(() => src.consume(), /E_RESCAN/)
})

test('UT-VAL-04 NDJSON：每帧一行，可复查', () => {
  const dir = writeFrames(join(root, 'out/inj/ndjson'), 5, (i) => [10 + i, 10, 10])
  const nd = join(root, 'out/inj/ndjson.ndjson')
  const scan = scanSequence(openFrameSource(dir).consume(), { ndjsonPath: nd })
  assert.equal(scan.frames.length, 5)
  const lines = readFileSync(nd, 'utf8').trim().split('\n')
  assert.equal(lines.length, 5)
  assert.ok(JSON.parse(lines[0] as string).pixelSha256.length === 64)
})

test('单遍扫描区分局部强变化与相同均值的均匀变化，忽略透明度通道', () => {
  const dir = writeFrames(join(root, 'out/inj/local-change'), 3, () => [0, 0, 0])
  const png = new PNG({ width: 8, height: 8 })
  png.data.fill(0)
  png.data.fill(240, 0, 8 * 4)
  writeFileSync(join(dir, 'frame_000002.png'), PNG.sync.write(png))
  const frames = scanSequence(openFrameSource(dir).consume()).frames
  assert.equal(frames[0]!.diffRms, 0)
  for (const frame of frames.slice(1)) {
    assert.equal(frame.diffPrev, 30 / 255)
    assert.equal(frame.diffRms, Math.sqrt((240 * 240) / 8) / 255)
  }
})

test('UT-VAL-05 归因取最内层（depth 最大）', () => {
  const p = plan({
    frameAttribution: {
      kind: 'ranges',
      ranges: [
        {
          start: 0,
          end: 12,
          active: [
            { id: 'segment.a', version: '1.0.0', depth: 1 },
            { id: 'shot.b', version: '1.0.0', depth: 2 }
          ]
        }
      ]
    }
  })
  const ref = attributeFrame(3, p)
  assert.equal(ref.kind, 'component')
  assert.equal(ref.id, 'shot.b@1.0.0')
})

test('UT-VAL-06 自身异常 ≠ 内容不合格（VAL-SELF-001 → error）', () => {
  const r = selfError(new Error('ffprobe crashed'))
  assert.equal(r.status, 'error')
  assert.equal(r.ruleId, 'VAL-SELF-001')
  assert.match(String(r.message), /tool error/)
})

test('UT-VAL-07 六类媒体/音频未参与时报告 status=incomplete（不得 pass）', () => {
  const dir = writeFrames(join(root, 'out/inj/incomplete'), 3, (i) => [10 + i, 12, 14])
  const scan = scanOf(dir)
  const rep = validateOutput({
    frames: scan.frames,
    regions: scan.regions,
    plan: plan({ durationFrames: 3 }),
    manifests: new Map([[manifestKey('shot.x', '1.0.0'), manifest()]]),
    toolVersions: tools
  })
  assert.equal(rep.status, 'incomplete')
  assert.ok(rep.rules.some((r) => r.ruleId === 'VAL-INT-001' && r.status === 'incomplete'))
})

test('GT-G20-INSTANCE 仅第二个实例全黑，G20 与校验器归因一致', async () => {
  const dir = writeFrames(join(root, 'out/inj/instance-color'), 12, (i) => (i < 6 ? [255, 255, 255] : [0, 0, 0]))
  const p = plan()
  p.components = ['first', 'second'].map((instancePath, i) => ({
    ...p.components[0]!,
    instancePath,
    startFrame: i * 6,
    endFrame: (i + 1) * 6
  }))
  const rect = { x: 0, y: 0, width: 8, height: 8 }
  const m = manifest({
    acceptance: {
      colorDeviation: {
        space: 'srgb',
        metric: 'maxChannelDelta',
        sampleRegions: [{ id: 'glow', rect, frames: 'all', expect: { kind: 'effect' } }]
      }
    }
  } as Partial<ComponentManifest>)
  const manifests = new Map([[manifestKey('shot.x', '1.0.0'), m]])
  const scan = scanOf(
    dir,
    p.components.map((c) => ({
      key: regionSampleKey(c.instancePath, 'glow'),
      rect,
      expectRgb: null,
      maxDelta: 0,
      startFrame: c.startFrame,
      endFrame: c.endFrame
    }))
  )
  assert.deepEqual(
    scan.regions.map((r) => [r.framesJudged, r.framesWithContent]),
    [
      [6, 6],
      [6, 0]
    ]
  )
  const rep = validateOutput({ frames: scan.frames, regions: scan.regions, plan: p, manifests, toolVersions: tools })
  assert.deepEqual(
    rep.rules.filter((r) => r.ruleId === 'VAL-COL-005' && r.status === 'fail').map((r) => r.objectRef?.id),
    ['second']
  )
  const vs = await regionColorsGate.run({
    stage: 'P',
    root,
    packagedComponentRoot: colorThemeRoot,
    workDir: root,
    plan: p,
    manifestSet: manifests,
    regionStats: scan.regions,
    frameStats: scan.frames,
    project: { id: 'x', theme: { base: 'g20-fixture' }, thresholds: DEFAULT_THRESHOLDS },
    overrides: { forced: [], waivers: [], envDrift: false }
  } as never)
  assert.deepEqual(
    vs.filter((v) => v.status === 'block').map((v) => [v.ruleId, v.objectId]),
    [['G20/COL-EFFECT-EMPTY', 'second']]
  )
})
