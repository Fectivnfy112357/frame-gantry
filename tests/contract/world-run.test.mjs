import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, writeFileSync, readFileSync, readdirSync } from 'node:fs'
import { execFileSync, spawnSync } from 'node:child_process'
import { dirname, join } from 'node:path'
import { compileAssembly } from '@framegantry/compiler'
import { ASSEMBLY_VERSION, sha256Hex } from '@framegantry/schema'
import {
  renderArtifact,
  buildHyperframesArgv,
  queryWorld,
  compareWorldRuns,
  requestDelivery,
  acceptDelivery,
  queryDelivery
} from '@framegantry/runtime'
import { postprocess, requestDigest } from '@framegantry/postprocess'
import { verifyDelivery } from '@framegantry/gates'
import { fixtureManifest, fixtureTheme } from '../helpers/engine-fixtures.ts'

const toolchainRoot = process.cwd()

async function fixture(fps) {
  mkdirSync('out/capture', { recursive: true })
  const root = mkdtempSync(join(toolchainRoot, 'out/capture/world-'))
  const folder = join(root, 'components/effects/crossing')
  mkdirSync(join(folder, 'src'), { recursive: true })
  const wav = execFileSync('ffmpeg', [
    '-v',
    'error',
    '-f',
    'lavfi',
    '-i',
    "aevalsrc='if(eq(n,0),0.9,0)':s=48000:d=0.04",
    '-f',
    'wav',
    '-'
  ])
  const manifest = fixtureManifest('effect.crossing', 'dom')
  manifest.assets.push({ kind: 'audio', path: 'click.wav', bytes: wav.length, required: true, sha256: sha256Hex(wav) })
  const other = Buffer.from(wav)
  other[other.length - 24] ^= 127
  manifest.assets.push({
    kind: 'audio',
    path: 'other.wav',
    bytes: other.length,
    required: true,
    sha256: sha256Hex(other)
  })
  writeFileSync(join(folder, 'other.wav'), other)
  writeFileSync(join(folder, 'manifest.json'), JSON.stringify(manifest))
  writeFileSync(join(folder, 'click.wav'), wav)
  writeFileSync(
    join(folder, 'src/index.ts'),
    `
    export default {
      mount(_,ctx){
        ctx.world.motion('path',{partId:'tip',keys:[{frame:0,position:[-1.04,0,0]},{frame:120,position:[6.96,0,0]}],
          spray:{ratePerSecond:120,windowSeconds:0.05,lifeSeconds:0.25,acceleration:[0,-9.8,0]}})
      }
    }`
  )
  const theme = fixtureTheme()
  const doc = {
    assemblyVersion: ASSEMBLY_VERSION,
    composition: { id: 'crossing', width: 128, height: 72, fps, durationFrames: 12, seed: 42 },
    theme: { base: theme.id },
    components: [
      { path: 'source', component: { id: manifest.id, version: manifest.version }, stage: 'dom', durationFrames: 1 }
    ]
  }
  const world = {
    id: 'lab',
    sources: [
      {
        object: 'probe',
        producer: { instance: 'source', key: 'path' },
        readers: [],
        sourceSeconds: [0, 1],
        stepsPerSecond: 120,
        surfaceIds: ['slot'],
        requireReplay: ['time', 'state', 'events']
      }
    ],
    surfaces: [{ id: 'slot', min: [0, -1, -1], max: [0.001, 1, 1], velocity: [0, 0, 0] }],
    plays: [0, 6].map((f, i) => ({
      object: 'probe',
      clip: 'pass',
      playbackId: 'take' + i,
      segments: [{ outputFrames: [f, f + 6], sourceStartSeconds: 0, rate: 1 }]
    })),
    sounds: [{ track: 'cue', object: 'probe', surfaceId: 'slot', asset: 'click.wav', gain: 1 }]
  }
  const build = (subframe = false) =>
    compileAssembly(doc, {
      root,
      toolchainRoot,
      theme,
      themeId: theme.id,
      outDir: mkdtempSync(join(root, 'build-')),
      subframe,
      world
    })
  const render = async ({ artifact, plan }, segments, folder, exposure) => {
    const outDir = folder ?? mkdtempSync(join(root, 'take-'))
    const buildArgv = (range) =>
      buildHyperframesArgv({
        workers: 1,
        envDrift: false,
        fps,
        compositionWidth: 128,
        compositionHeight: 72,
        outDir: join(outDir, 'frames'),
        compositionFile: artifact.entry,
        range
      })
    const result = await renderArtifact(artifact, plan, {
      root: toolchainRoot,
      outDir,
      workers: 1,
      envDrift: false,
      selfCompare: false,
      argv: buildArgv(),
      buildArgv,
      segments,
      exposure,
      resume: segments?.length > 1
    })
    const { runId } = result
    const observed = queryWorld(outDir, { runId })
    return { result, plan, outDir, runId, observed }
  }
  return { world, build, render, project: { doc, theme, root, world, toolchainRoot } }
}

async function pulses({ result, outDir, plan, observed }) {
  const { fps } = plan
  const settings = {
    runId: result.runId,
    encodeSpec: { ...plan.encodeSpec, streamLayout: 'video+audio' },
    target: { lufs: null, truePeakDbtp: null }
  }
  const request = requestDelivery(outDir, settings)
  await assert.rejects(postprocess({ ...request, fps: fps + 1 }), /E_DELIVERY_REQUEST/)
  const path = join(dirname(request.outFile), 'request.json')
  for (const mutate of [
    (r) => r.delivery.firstFrame++,
    (r) => r.delivery.audioWindow.from++,
    (r) => r.fps++,
    (r) => r.audioTracks[0].startSeconds++,
    (r) => r.audioTracks.reverse(),
    (r) => (r.framesDir = result.first.frames.dir),
    (r) => (r.delivery.frameHashes[0] = 'bad')
  ]) {
    const changed = structuredClone(request)
    mutate(changed)
    changed.delivery.requestDigest = requestDigest(changed)
    writeFileSync(path, JSON.stringify(changed))
    await assert.rejects(postprocess(changed), /E_DELIVERY_REQUEST/)
  }
  writeFileSync(path, JSON.stringify(request))
  const { mediaPath, receipt } = await postprocess(request)
  assert.ok(receipt.decodedAudio.samples >= receipt.mix.samples)
  assert.equal(receipt.mix.samples, observed.window.samples)
  assert.equal(queryDelivery(outDir, { runId: result.runId })[0].status, 'pending')
  assert.throws(() => acceptDelivery(outDir, { runId: result.runId, receipt, checks: {} }), /E_DELIVERY_CHECKS/)
  const other = requestDelivery(outDir, { ...settings, gains: [0.3, 0.8] })
  assert.notEqual(other.delivery.deliveryId, receipt.deliveryId)
  const streams = JSON.parse(
    execFileSync('ffprobe', ['-v', 'error', '-show_streams', '-of', 'json', mediaPath])
  ).streams
  assert.equal(streams.length, 2)
  for (const stream of streams) assert.equal(stream.start_pts, 0)
  const pcm = execFileSync('ffmpeg', ['-v', 'error', '-i', mediaPath, '-f', 's16le', '-ac', '1', '-'])
  const peaks = []
  for (let start = 0; start < pcm.length / 2; start += 100) {
    let peak = start
    for (let i = start; i < Math.min(start + 100, pcm.length / 2); i++)
      if (Math.abs(pcm.readInt16LE(i * 2)) > Math.abs(pcm.readInt16LE(peak * 2))) peak = i
    if (Math.abs(pcm.readInt16LE(peak * 2)) > 8000) peaks.push(peak)
  }
  const expected = [0, 6].map(
    (shift) => Math.round((0.13 + shift / fps) * 48000) - Math.round((observed.coverage[0] * 48000) / fps)
  )
  assert.deepEqual(peaks, expected)
  assert.deepEqual(
    observed.cues.map((c) => c.localSample),
    expected
  )
  const decoded = { runId: result.runId, sha256: sha256Hex(readFileSync(mediaPath)), peaks, expected, streams }
  writeFileSync(join(outDir, 'decoded.json'), JSON.stringify(decoded))
  const checks = await verifyDelivery(request, receipt, {
    pulses: expected.map((sample) => ({ sample, radius: 1, minPeak: 0.1 }))
  })
  const item = { runId: result.runId, receipt, checks }
  assert.ok(
    checks.verdicts.every((c) => c.status === 'pass'),
    JSON.stringify(checks.verdicts)
  )
  assert.throws(() => acceptDelivery(outDir, { ...item, checks: structuredClone(checks) }), /E_DELIVERY_CHECKS/)
  assert.deepEqual(acceptDelivery(outDir, item), acceptDelivery(outDir, item))
  assert.deepEqual(
    queryDelivery(outDir, { runId: item.runId })
      .map((d) => d.status)
      .sort(),
    ['accepted', 'pending']
  )
  if (fps === 29) {
    const source = request.audioTracks[0].src
    const original = readFileSync(source)
    const otherWav = Buffer.from(original)
    otherWav[otherWav.length - 24] ^= 127
    assert.ok(observed.assets.some((a) => a.sha256 === sha256Hex(otherWav)))
    writeFileSync(source, otherWav)
    assert.throws(() => requestDelivery(outDir, settings), /E_DELIVERY_ASSET/)
    assert.equal(queryDelivery(outDir, { runId: item.runId, deliveryId: receipt.deliveryId })[0].status, 'invalid')
    writeFileSync(source, original)
    const evidence = readFileSync(receipt.mix.path)
    writeFileSync(receipt.mix.path, evidence.subarray(0, 16))
    assert.equal(queryDelivery(outDir, { runId: item.runId, deliveryId: receipt.deliveryId })[0].status, 'invalid')
    writeFileSync(receipt.mix.path, evidence)
    const alternate = await postprocess(other)
    const repeat = await verifyDelivery(other, alternate.receipt)
    acceptDelivery(outDir, { runId: item.runId, receipt: alternate.receipt, checks: repeat })
    assert.deepEqual(
      queryDelivery(outDir, { runId: item.runId }).map((d) => d.status),
      ['accepted', 'accepted']
    )
    assert.notEqual(alternate.receipt.mix.sha256, receipt.mix.sha256)
  }
}

test('无可见读者的窄槽仍派发两次播放，部分交付与整片时钟、解码脉冲和离线回查相符', async () => {
  const { build, render } = await fixture(24)
  const compiled = await build()
  const full = await render(compiled)
  const local = await render(compiled, [{ index: 0, start: 3, end: 11, frames: 9 }])
  await pulses(full)
  await pulses(local)
  assert.equal(local.observed.events.length, 2)
  assert.equal(local.observed.cues[0].localSample, 240)
  const query = (opts) => queryWorld(full.outDir, { runId: full.runId, ...opts })
  assert.equal(query({ sourceSeconds: 0.13 }).outputs.length, 2)
  assert.deepEqual(query({ frame: 3 }).samples[0].reads, [])
  for (const invalid of [
    { frame: 0.1 },
    { frame: 12 },
    { sourceRange: [5, 6] },
    { sourceRange: [0, 0] },
    { sourceRange: [0, 1, 2] },
    { sourceSeconds: 1 },
    { object: '' },
    { view: 'source' },
    { instancePath: 'absent' },
    { revision: 'stale' },
    { playbackId: ' ' },
    { ray: { direction: [1, 0, 0] } },
    { rayKey: 'missing' },
    { frame: 1, playbackId: 'take1' }
  ])
    assert.throws(() => query(invalid), /E_WORLD_QUERY/)
  const before = readdirSync(full.outDir)
  for (const frame of [6, 3, 3, 0, 11]) assert.deepEqual(query({ frame }).samples[0], full.observed.samples[frame])
  assert.deepEqual(readdirSync(full.outDir), before)
  const index = join(full.outDir, 'runs', full.runId + '.json')
  const damaged = JSON.parse(readFileSync(index))
  damaged.archives[0].commits.pop()
  writeFileSync(index, JSON.stringify(damaged))
  assert.throws(() => query({ frame: 1 }), /damaged index/)
})

test('29 fps 从绝对边界取整，局部声音经过实际编码和解码后仍按 48 kHz 落点', async () => {
  const { build, render } = await fixture(29)
  await pulses(await render(await build(), [{ index: 0, start: 2, end: 11, frames: 10 }]))
})

// 只隔离旧指纹的比较条件。版本与机器字段使用测试输入，不对本机做发布声明。
function fingerprint({ plan, result, observed }) {
  const env = result.first.renderEnv
  return {
    projectDigest: 'fixture',
    planDigest: observed.identity.plan,
    themeDigest: observed.identity.theme,
    registryDigest: observed.identity.registry,
    moduleDigest: observed.identity.modules,
    assetDigest: observed.identity.assets,
    sdkVersion: plan.sdkVersion,
    hostFramesVersion: env.hostFramesVersion,
    ffmpegVersion: 'fixture',
    ffprobeVersion: 'fixture',
    machineId: 'fixture',
    fontDigest: 'fixture',
    chromeVersion: env.chromeVersion,
    chromeFlagsBackend: env.chromeFlagsBackend,
    rasterBackend: env.rasterBackend,
    workers: 1,
    fps: plan.fps,
    width: plan.outputWidth,
    height: plan.outputHeight,
    durationFrames: plan.durationFrames,
    seed: plan.seed,
    renderMode: plan.renderMode,
    thresholds: plan.thresholds,
    baselineId: null,
    baselineSource: 'self-compare',
    envDriftAllowed: false,
    captureModeActual: env.captureModeActual,
    hostDerivedFlags: [],
    gatesExecuted: [],
    forcedGates: [],
    waivers: [],
    status: 'unverified',
    supersample: false,
    segmentParallelism: 1,
    variantSelections: {},
    authoringVersion: 'fixture',
    authoringDegraded: []
  }
}

test('重采样与分段同条件复现，速率单改不得借旧指纹或旧段，段回执缺项重抓', async () => {
  const { build, render, world } = await fixture(24)
  const compiled = await build()
  const full = await render(compiled)
  const segments = [
    { index: 0, start: 0, end: 5, frames: 6 },
    { index: 1, start: 6, end: 11, frames: 6 }
  ]
  const split = await render(compiled, segments)
  const reference = { ...full, fingerprint: fingerprint(full) }
  const same = compareWorldRuns(reference, { ...split, fingerprint: fingerprint(split) })
  assert.equal(same.mode, 'C1', JSON.stringify(same))
  assert.ok(Object.values(same.comparisons).every((c) => c.equal))
  const meta = join(split.outDir, 'frames/seg-0000/segment.meta.json')
  const damaged = JSON.parse(readFileSync(meta))
  damaged.archive.commits.pop()
  writeFileSync(meta, JSON.stringify(damaged))
  const retry = await render(compiled, segments, split.outDir)
  assert.deepEqual(
    retry.result.segments.map((s) => !!s.reused),
    [false, true]
  )
  for (const mutate of [
    (c) => (c.inputs = 'wrong'),
    (c) => (c.active[0].random = null),
    (c) => (c.active[0].events = null)
  ]) {
    const body = JSON.parse(readFileSync(meta))
    assert.ok(body.cursor.active[0].random.indices.length)
    mutate(body.cursor)
    writeFileSync(meta, JSON.stringify(body))
    const recovered = await render(compiled, segments, split.outDir)
    assert.deepEqual(
      recovered.result.segments.map((s) => !!s.reused),
      [false, true]
    )
    assert.deepEqual(
      recovered.observed.samples.map((s) => s.states),
      full.observed.samples.map((s) => s.states)
    )
  }
  const drift = compareWorldRuns(reference, {
    ...split,
    fingerprint: { ...fingerprint(split), machineId: 'different' }
  })
  assert.equal(drift.mode, 'C3')
  world.plays[1].segments[0].rate = 0.5
  const changed = await render(await build(), segments, split.outDir)
  assert.ok(changed.result.segments.every((s) => !s.reused))
  const diff = compareWorldRuns(reference, { ...changed, fingerprint: fingerprint(changed) })
  assert.equal(diff.base.mode, 'C1')
  assert.equal(diff.mode, 'C3')
  assert.notEqual(changed.observed.revision, full.observed.revision)
  assert.equal(diff.comparisons.time.frame, 7)
  assert.equal(diff.comparisons.events.equal, false)
  assert.equal(diff.comparisons.pixels.equal, true)
  assert.equal(compareWorldRuns(full, split).mode, 'C3')
})

test('曝光子样本读取对应分数时刻的实际请求与原图，不能用整帧或子页零时刻替代', async () => {
  const { build, render } = await fixture(24)
  const project = await build(true)
  const { outDir, runId, result } = await render(project, [{ index: 0, start: 3, end: 3, frames: 1 }], undefined, {
    authorized: true,
    shot: { start: 0, end: 11 },
    samples: 2,
    shutter: 0.5
  })
  const read = (sampleIndex) => queryWorld(outDir, { runId, frame: 3, sampleIndex }).samples[0]
  const reference = read()
  assert.equal(reference.evidence.purpose, 'integer-reference')
  assert.deepEqual(reference.exposurePlan.times, [2.875, 3.125])
  for (const [i, time] of [2.875, 3.125].entries()) {
    const sample = read(i)
    assert.equal(sample.frame, 3)
    assert.equal(sample.sampleFrame, time)
    assert.equal(sample.weight, 0.5)
    assert.equal(sample.seconds, time / 24)
    assert.equal(sample.evidence.pageSeconds, 0)
    assert.equal(sample.evidence.purpose, 'exposure')
    assert.equal(sample.evidence.image.path, join(result.exposure.archives[i].framesDir, 'frame_000001.png'))
    assert.notEqual(sample.evidence.launch, reference.evidence.launch)
    assert.equal(sample.states[0].sourceSeconds, time / 24)
    assert.ok(Math.abs(sample.states[0].position[0] - (-1.04 + (8 * time) / 24)) < 1e-10)
  }
  for (const value of [-1, 0.5, 2, 'display']) assert.throws(() => read(value), /E_WORLD_QUERY/)
  assert.throws(() => queryWorld(outDir, { runId, sampleIndex: 0 }), /expected frame/)
})

test('左段完成后中断，新进程续渲核对原始参数、日志和中间帧，后续状态与连续采样相同', async () => {
  const { project, build, render } = await fixture(24)
  const reference = await render(await build())
  const segments = [
    { index: 0, start: 0, end: 5, frames: 6 },
    { index: 1, start: 6, end: 11, frames: 6 }
  ]
  const outDir = mkdtempSync(join(project.root, 'restart-'))
  function start(options = {}) {
    return spawnSync(process.execPath, ['tests/helpers/capture-restart.mjs'], {
      input: JSON.stringify({ ...project, outDir, segments, ...options }),
      encoding: 'utf8'
    })
  }
  const aborted = start({ cut: true })
  assert.equal(aborted.status, 74, aborted.stderr)
  const restart = () => {
    const child = start()
    assert.equal(child.status, 0, child.stderr)
    const { runId, reused } = JSON.parse(readFileSync(join(outDir, 'resumed.json')))
    const result = queryWorld(outDir, { runId })
    const facts = (sample) => [sample.states, sample.evidence.image.sha256]
    assert.deepEqual(result.samples.map(facts), reference.observed.samples.map(facts))
    assert.deepEqual(result.events, reference.observed.events)
    assert.deepEqual(
      result.cues.map((c) => c.localSample),
      reference.observed.cues.map((c) => c.localSample)
    )
    return reused
  }
  assert.deepEqual(restart(), [true, false])
  const changed = start({ change: true })
  assert.notEqual(changed.status, 0)
  assert.match(changed.stderr, /E_CAPTURE_ARGUMENTS/)
  writeFileSync(join(outDir, 'frames/seg-0000/frame_000003.png'), 'broken')
  assert.deepEqual(restart(), [false, true])
  writeFileSync(join(outDir, 'hyperframes.seg-0000.log'), 'broken')
  assert.deepEqual(restart(), [false, true])
})
