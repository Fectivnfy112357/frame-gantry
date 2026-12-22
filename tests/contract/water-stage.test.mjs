import test from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { PNG } from 'pngjs'
import { verifyDelivery } from '@framegantry/gates'
import { capture, declare, theme } from '../fixtures/world-views/project.mjs'

function project(speed, detail, mirror) {
  const toolchainRoot = process.cwd()
  const base = join(toolchainRoot, 'out/world')
  mkdirSync(base, { recursive: true })
  const root = mkdtempSync(join(base, 'water-'))
  const tone = execFileSync('ffmpeg', [
    '-v',
    'error',
    '-f',
    'lavfi',
    '-i',
    'sine=f=880:d=0.01:r=48000',
    '-f',
    'wav',
    'pipe:1'
  ])
  const component = declare(
    root,
    'channel',
    true,
    [
      { name: 'path', type: 'series', maxItems: 8 },
      { name: 'wind', type: 'series', maxItems: 1 },
      { name: 'detail', type: 'enum', enum: ['yes', 'no'] },
      ...(mirror ? [{ name: 'mirror', type: 'enum', enum: ['off', 'on', 'twice'] }] : [])
    ],
    {},
    { 'tone.wav': tone },
    new URL('../fixtures/lifting-stage/' + (mirror ? 'basin' : 'channel') + '.ts', import.meta.url)
  )
  const keys = [
    [0, -1.5, 1],
    [4, -1.5, -0.5],
    [10, -1, -0.5],
    [14, -1, 1],
    [18, -1, 1],
    [22, -1, -0.5],
    [24, -1, 0.5]
  ]
  const wind = [
    {
      id: 'breeze',
      origin: [0, 0, 0],
      basis: [
        [1, 0, 0],
        [0, 1, 0],
        [0, 0, 1]
      ],
      spacing: [1, 1, 1],
      size: [1, 1, 1],
      components: 3,
      unit: 'm/s',
      encoding: 'float32',
      space: 'world',
      outside: 'clamp',
      interpolation: 'linear',
      location: 'center',
      times: [0],
      values: [speed, 0, 0]
    }
  ]
  const paths = ['gate', 'monitor', 'bank', 'float', 'still']
  const components = paths.map((path, i) => ({
    component,
    path,
    stage: 'three',
    rect: { x: (i % 3) * 192, y: Math.floor(i / 3) * 148, w: 192, h: 148 },
    slots: {
      wind,
      detail: i === 1 ? 'no' : detail,
      path:
        i === 1
          ? []
          : keys.map(([frame, x, y]) => ({
              frame,
              position: [i === 2 ? 1.7 : i === 3 ? -1 : x, i === 3 ? -0.25 : y, 0]
            }))
    }
  }))
  const assembly = {
    assemblyVersion: 'qpa/1.1.0',
    composition: { id: 'channel', width: 576, height: 296, fps: 24, durationFrames: 27, seed: 11 },
    theme: { base: theme.id },
    components
  }
  const objects = ['gate', 'bank', 'float', 'still']
  const world = {
    id: 'basin',
    surfaces: ['moving', 'level'].map((id, i) => ({
      id,
      min: [-2, -1, -1],
      max: [2, 0, 1],
      velocity: [0, 0, 0],
      water: {
        wakeSeconds: 1 / 24,
        decaySeconds: 0.25,
        shoreSlopeX: 0.4,
        ...(i
          ? {}
          : {
              levels: [
                [0, 0],
                [0.25, 0.25],
                [0.75, 0.25],
                [1, 0]
              ]
            })
      }
    })),
    sources: objects.map((object) => ({
      object,
      producer: { instance: object, key: 'guide' },
      readers: [
        { instance: object, key: 'track' },
        ...(object === 'gate' ? [{ instance: 'monitor', key: 'track' }] : [])
      ],
      surfaceIds: [object === 'still' ? 'level' : 'moving'],
      sourceSeconds: [0, 1],
      stepsPerSecond: 24,
      requireReplay: ['time', 'state', 'events']
    })),
    plays: objects.map((object) => ({
      object,
      clip: 'down',
      playbackId: 'main',
      segments: [
        { outputFrames: [0, 9], sourceStartSeconds: 0, rate: 1 },
        { outputFrames: [9, 12], sourceStartSeconds: 0.375, rate: 0 },
        { outputFrames: [12, 27], sourceStartSeconds: 0.375, rate: 1 }
      ]
    })),
    sounds: [{ object: 'gate', track: 'splash', surfaceId: 'moving', asset: 'tone.wav', gain: 1 }]
  }
  if (mirror) {
    assembly.components = components.slice(0, 2)
    assembly.composition.width = 384
    assembly.composition.height = 148
    assembly.components[0].slots.mirror = mirror
    assembly.components[1].slots.mirror = 'off'
    assembly.components[0].slots.path = [
      { frame: 0, position: [0, 1, 0] },
      { frame: 6, position: [0, -1, 0] },
      { frame: 24, position: [0, -1, 0] }
    ]
    world.surfaces = [
      {
        id: 'moving',
        min: [-2, -2, -1.5],
        max: [2, 0, 1.5],
        velocity: [0, 0, 0],
        water: { wakeSeconds: 1 / 24, decaySeconds: 0.25, shoreSlopeX: 0 }
      }
    ]
    world.sources = world.sources.slice(0, 1)
    world.plays = world.plays.slice(0, 1)
  }
  return { root, toolchainRoot, assembly, world, theme, delivery: true }
}
function reflectionPixels(file) {
  const { data, width, height } = PNG.sync.read(readFileSync(file))
  const warm = [0, 0]
  for (let y = height / 2 + 1; y < height; y++)
    for (let x = 0; x < width; x++) {
      const i = 4 * (y * width + x)
      if (data[i] > data[i + 2] + 50 && data[i] > 120) warm[Number(x >= width / 2)]++
    }
  return warm
}
test('真实平面倒影和独立曝光子页各自求值，双视图入水只有一次实际发声', async (t) => {
  const exposure = { authorized: true, samples: 2, shutter: 0.5, shot: { start: 0, end: 26 } }
  let firstPcm
  for (const mirror of ['on', 'off']) {
    const plan = project(0, 'no', mirror)
    const reflected = mirror === 'on'
    if (!reflected) plan.exposure = exposure
    const run = await capture(plan, 2, 4)
    t.diagnostic(run.outDir)
    const { events, cues, samples } = run.read()
    assert.deepEqual(
      events.map((e) => [e.kind, e.seconds]),
      [['enter', 0.125]]
    )
    assert.equal(cues.length, 1)
    assert.equal(run.result.audioTracks.length, 1)
    for (const row of samples) {
      assert.equal(row.states.length, 1)
      assert.deepEqual(
        row.reads.map((r) => r.indices),
        [[0], [0]]
      )
      assert.equal(row.states[0].particles.length, row.frame >= 3 ? 1 : 0)
    }
    let imageEvidence
    if (reflected) {
      imageEvidence = samples.map((row) => reflectionPixels(row.evidence.image.path))
      assert.ok(imageEvidence[0][0] > 0, JSON.stringify(imageEvidence))
      assert.equal(imageEvidence[0][1], 0)
      assert.deepEqual(imageEvidence[2], [0, 0])
    } else {
      assert.equal(run.result.selection.kind, 'exposure')
      assert.equal(run.request.framesDir, run.result.exposure.dir)
      imageEvidence = [0, 1].map((sampleIndex) => {
        const sample = run.read({ frame: 3, sampleIndex }).samples[0]
        assert.equal(sample.sampleFrame, sampleIndex ? 3.125 : 2.875)
        assert.equal(sample.states[0].particles.length, sampleIndex)
        assert.deepEqual(
          sample.reads.map((r) => r.indices),
          [[0], [0]]
        )
        return { frame: sample.sampleFrame, image: sample.evidence.image, state: sample.states[0] }
      })
      assert.notEqual(imageEvidence[0].image.sha256, imageEvidence[1].image.sha256)
      assert.throws(() => run.read({ frame: 3, sampleIndex: 2 }), /E_WORLD_QUERY/)
    }
    const checks = await verifyDelivery(run.request, run.movie.receipt, {
      pulses: [{ sample: 2014, radius: 14, minPeak: 0.06 }]
    })
    assert.ok(
      checks.verdicts.every((v) => v.status === 'pass'),
      JSON.stringify(checks)
    )
    const pcm = run.movie.receipt.decodedAudio
    if (firstPcm) assert.equal(pcm.sha256, firstPcm)
    firstPcm = pcm.sha256
    const bytes = readFileSync(pcm.path)
    const waveform = new Float32Array(bytes.buffer, bytes.byteOffset, 6000 * pcm.channels)
    const peaks = Array.from({ length: 3 }, (_, i) =>
      Math.max(...waveform.slice(i * 2000 * pcm.channels, (i + 1) * 2000 * pcm.channels).map(Math.abs))
    )
    // 本夹具的单音位于第二帧内。AAC 的前回声可有低电平泄漏，不能在首尾再出现同等级脉冲。
    assert.ok(peaks[0] < 0.01 && peaks[1] > 0.06 && peaks[2] < 0.01, JSON.stringify(peaks))
    writeFileSync(
      join(run.outDir, 'basin.json'),
      JSON.stringify({ mirror, events, cues, imageEvidence, peaks, pcm, checks }, null, 2)
    )
  }
  await assert.rejects(capture(project(0, 'no', 'twice'), 2, 2), /E_REFLECTION_ID/)
  await assert.rejects(
    capture({ ...project(0, 'no', 'off'), exposure: { ...exposure, authorized: false } }, 2, 2),
    /E_MOTION_BLUR_NOT_AUTHORIZED/
  )
})
test('变化水位和平均面各按自身时钟求交，闸板两次入水与双视图共用状态，风向驱动布条和水滴', async (t) => {
  const results = []
  for (const [speed, detail] of [
    [0, 'no'],
    [1, 'yes'],
    [-1, 'no']
  ]) {
    const run = await capture(project(speed, detail), 0, 26)
    const { samples, events, cues } = run.read()
    t.diagnostic(run.outDir)
    const crossings = events.filter((e) => e.object === 'gate')
    assert.deepEqual(
      crossings.map((e) => e.kind),
      ['enter', 'exit', 'enter', 'exit']
    )
    assert.ok(Math.abs(crossings[0].seconds - 0.1) < 1e-12)
    assert.ok(Math.abs(crossings[1].seconds - 0.5) < 1e-12)
    assert.equal(events.filter((e) => e.object === 'bank').length, 0)
    assert.ok(events.filter((e) => e.object === 'float').every((e) => e.isInitialOverlap))
    assert.ok(events.find((e) => e.object === 'still').seconds > crossings[0].seconds)
    assert.equal(cues.length, 2)
    const byFrame = samples.map((s) => s.states.find((state) => state.object === 'gate'))
    assert.equal(samples[8].reads.filter((r) => r.indices.includes(0)).length, 2)
    assert.ok(byFrame[8].feedback.some((w) => w.direction[0] < 0))
    assert.equal(byFrame[22].feedback.length, 0)
    assert.equal(byFrame[0].surfaces[0].wet.x1, 0.5)
    assert.equal(byFrame[8].surfaces[0].wet.x1, 1.125)
    assert.equal(new Set(samples.slice(9, 13).map((s) => s.evidence.image.sha256)).size, 1)
    const droplet = byFrame[4].particles[0]
    assert.ok(Math.abs(droplet.position[0] - (-1.5 + speed * (4 / 24 - 0.1))) < 1e-9)
    const image = PNG.sync.read(readFileSync(samples[4].evidence.image.path))
    const colors = [[], []]
    let changedByNormals = 0
    for (let y = 0; y < 148; y++)
      for (let x = 0; x < 192; x++) {
        const i = 4 * (y * image.width + x)
        const [r, g, b] = image.data.subarray(i, i + 3)
        if ([0, 1, 2].some((channel) => image.data[i + channel] !== image.data[i + channel + 192 * 4]))
          changedByNormals++
        if (g > 135 && g - r > 60 && g - b > 35) colors[0].push(x)
        if (r > 165 && b > 150 && r - g > 55) colors[1].push(x)
      }
    assert.equal(changedByNormals > 0, detail === 'yes')
    assert.ok(
      colors.every((c) => c.length > 0),
      JSON.stringify(colors)
    )
    const centers = colors.map((c) => c.reduce((n, x) => n + x, 0) / c.length)
    const checks = await verifyDelivery(run.request, run.movie.receipt, {
      pulses: [
        { sample: 4814, radius: 14, minPeak: 0.06 },
        { sample: 46514, radius: 14, minPeak: 0.06 }
      ]
    })
    assert.ok(
      checks.verdicts.every((v) => v.status === 'pass'),
      JSON.stringify(checks)
    )
    const evidence = { speed, detail, crossings, cues, centers, changedByNormals, checks }
    writeFileSync(join(run.outDir, 'water.json'), JSON.stringify(evidence, null, 2))
    results.push(evidence)
  }
  for (const i of [0, 1])
    assert.ok(
      results[1].centers[i] > results[0].centers[i] && results[0].centers[i] > results[2].centers[i],
      JSON.stringify(results.map((r) => r.centers))
    )
  assert.deepEqual(results[0].crossings, results[1].crossings)
  assert.deepEqual(results[0].crossings, results[2].crossings)
})
