import test from 'node:test'
import assert from 'node:assert/strict'
import { mediaIntegrityGate, parseRational } from '@framegantry/gates/post/media-integrity'
import { DEFAULT_THRESHOLDS } from '@framegantry/schema'

const spec = {
  codec: 'h264',
  pix_fmt: 'yuv420p',
  colorPrimaries: 'bt709',
  colorTransfer: 'bt709',
  colorMatrix: 'bt709',
  streamLayout: 'video'
}
const goodStream = {
  index: 0,
  codecType: 'video',
  codecName: 'h264',
  width: 320,
  height: 240,
  nbFrames: 24,
  avgFrameRate: '24/1',
  pixFmt: 'yuv420p',
  colorPrimaries: 'bt709',
  colorTransfer: 'bt709',
  colorSpace: 'bt709'
}

const ctx = (probe: any, over: any = {}) =>
  ({
    stage: 'P',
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
      encodeSpec: spec,
      envDrift: false,
      roundingLog: [],
      ...over
    },
    project: { id: 'x', thresholds: DEFAULT_THRESHOLDS },
    manifestSet: new Map(),
    root: '/tmp',
    workDir: '/tmp',
    overrides: { forced: [], waivers: [], envDrift: false },
    media: { path: 'out.mp4', probe, audio: null }
  }) as never
const run = (probe: any, over: any = {}) =>
  mediaIntegrityGate.run(ctx(probe, over)) as Array<{ ruleId: string; status: string }>
const probeOf = (stream: any, format: any = { durationSec: 1, formatName: 'mov,mp4' }) => ({
  format,
  streams: [stream]
})
const has = (vs: Array<{ ruleId: string; status: string }>, rule: string, status: string) =>
  vs.some((v) => v.ruleId === rule && v.status === status)

test('GT-G17-03 帧率不符（60/1 对 24）→ block', () => {
  const vs = run(probeOf({ ...goodStream, avgFrameRate: '60/1' }))
  assert.ok(has(vs, 'G17/INT-FPS', 'block'), JSON.stringify(vs))
})

test('GT-G17-03b 30/1 对 24 也拦；30000/1001 对 29.97 通过（有理帧率）', () => {
  assert.ok(has(run(probeOf({ ...goodStream, avgFrameRate: '30/1' })), 'G17/INT-FPS', 'block'))
  const ntsc = run(probeOf({ ...goodStream, avgFrameRate: '30000/1001', nbFrames: 30 }), {
    fps: 30000 / 1001,
    durationFrames: 30
  })
  assert.ok(!has(ntsc, 'G17/INT-FPS', 'block'), JSON.stringify(ntsc))
})

test('GN-G17-10 帧率不可解析 → needs-evidence（不得 pass）', () => {
  const vs = run(probeOf({ ...goodStream, avgFrameRate: '0/0' }))
  assert.ok(has(vs, 'G17/INT-FPS', 'needs-evidence'), JSON.stringify(vs))
})

test('GT-G17-01 GT-G17-02 GT-G17-04 GT-G17-05 GT-G17-06 GT-G17-07 GT-G17-08 GT-G17-09 其余七项与 spec 缺失各自 block', () => {
  assert.ok(has(run(probeOf(goodStream), { durationFrames: 48 }), 'G17/INT-DURATION', 'block'), 'duration')
  assert.ok(has(run(probeOf({ ...goodStream, width: 640, height: 480 })), 'G17/INT-RESOLUTION', 'block'), 'resolution')
  assert.ok(has(run(probeOf({ ...goodStream, nbFrames: 23 })), 'G17/INT-FRAMES', 'block'), 'frames')
  assert.ok(
    has(
      run({
        format: { durationSec: 1, formatName: 'mp4' },
        streams: [goodStream, { index: 1, codecType: 'audio', codecName: 'aac' }]
      }),
      'G17/INT-STREAMS',
      'block'
    ),
    'streams'
  )
  assert.ok(has(run(probeOf({ ...goodStream, codecName: 'hevc' })), 'G17/INT-CODEC', 'block'), 'codec')
  assert.ok(has(run(probeOf({ ...goodStream, pixFmt: 'yuv444p' })), 'G17/INT-PIXFMT', 'block'), 'pix_fmt')
  assert.ok(has(run(probeOf({ ...goodStream, colorSpace: 'bt470bg' })), 'G17/INT-COLOR', 'block'), 'colour')
  assert.ok(
    has(run(probeOf(goodStream), { encodeSpec: { ...spec, codec: '' } }), 'G17/INT-SPEC-MISSING', 'block'),
    'spec missing'
  )
  assert.ok(
    has(run(probeOf(goodStream), { encodeSpec: { ...spec, codec: 'av1' } }), 'G17/INT-SPEC-UNSUPPORTED', 'block'),
    'unsupported codec'
  )
})

test('GR-G17-01 八项全等 → pass；无媒体 → not-implemented', () => {
  const ok = run(probeOf(goodStream))
  assert.ok(
    ok.every((v) => v.status === 'pass'),
    JSON.stringify(ok)
  )
  const noMedia = mediaIntegrityGate.run({
    ...(ctx(probeOf(goodStream)) as Record<string, unknown>),
    media: undefined
  } as never) as Array<{ ruleId: string; status: string }>
  assert.deepEqual(
    noMedia.map((v) => v.status),
    ['not-implemented']
  )
})

test('parseRational 解析 24/1、30000/1001、24、非法值', () => {
  assert.equal(parseRational('24/1'), 24)
  assert.ok(Math.abs((parseRational('30000/1001') as number) - 29.97) < 0.001)
  assert.equal(parseRational('24'), 24)
  assert.equal(parseRational('0/0'), null)
  assert.equal(parseRational(undefined), null)
})
