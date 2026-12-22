import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import test from 'node:test'
import { PNG } from 'pngjs'
import { project, capture } from '../fixtures/world-views/project.mjs'

function near(actual, expected, error = 1e-9) {
  assert.ok(Math.abs(actual - expected) <= error, actual + ' expected ' + expected)
}
function frame(sample) {
  return PNG.sync.read(readFileSync(sample.evidence.image.path))
}
function pixels(image, x0, x1, y0, y1, match) {
  const result = []
  for (let y = y0; y < y1; y++)
    for (let x = x0; x < x1; x++) {
      const p = (y * image.width + x) * 4
      if (match(image.data[p], image.data[p + 1], image.data[p + 2])) result.push([x + 0.5, y + 0.5])
    }
  return result
}
function center(points) {
  assert.ok(points.length, 'missing rendered mark')
  return [0, 1].map((i) => points.reduce((sum, p) => sum + p[i], 0) / points.length)
}
const marker = (r, g, b) => r === 255 && g === 73 && b === 218
const probe = (r, g, b) => r > 150 && g > 95 && b < 100
const cyan = (r, g, b) => r < 90 && g > 150 && b > 150
const scale = 90 / Math.tan(Math.PI / 8)
function checkView(sample, view, depth, x0, offset = -26) {
  const read = sample.reads.find((r) => r.instancePath === view)
  assert.deepEqual(read.indices, [0])
  assert.ok(read.view.draws > 0)
  assert.equal(read.view.width, 320)
  assert.equal(read.localFrame, sample.frame - (x0 ? 360 : 282))
  const x = (sample.frame - 378) / 12
  const expected = 160 + (scale * x) / depth
  const [projection] = read.projections
  near(projection.pixel[0], expected)
  near(projection.pixel[1], 90)
  near(projection.compositionPixel[0], x0 + expected)
  assert.equal(projection.occlusion, 'unknown')
  const image = frame(sample)
  const label = center(pixels(image, x0, x0 + 320, 0, 90, marker))
  near(label[0], x0 + expected, 0.51)
  near(label[1], 90 + offset + 2)
  const actual = center(pixels(image, x0, x0 + 320, 76, 104, probe))
  // 读数用物体中心。可见正面在中心前方 35 mm，另加一个栅格采样误差。
  near(actual[0], x0 + expected, 1 + (Math.abs(expected - 160) * 0.036) / (depth - 0.036))
  return pixels(image, x0, x0 + 320, 76, 104, cyan)
}

// 已知的 32 ms、880 Hz 正弦样本作匹配滤波。AAC 不能逐值等同原始 PCM。
function decodedTone(file) {
  const raw = execFileSync(
    'ffmpeg',
    ['-v', 'error', '-i', file, '-map', '0:a:0', '-ac', '1', '-ar', '48000', '-f', 'f32le', 'pipe:1'],
    { stdio: ['ignore', 'pipe', 'pipe'] }
  )
  const pcm = new Float32Array(raw.buffer, raw.byteOffset, raw.byteLength / 4)
  const reference = Float32Array.from({ length: 1536 }, (_, i) => Math.sin((2 * Math.PI * 880 * i) / 48000))
  let best = -Infinity,
    start = -1
  for (let i = 0; i + reference.length <= pcm.length; i++) {
    let score = 0
    for (let j = 0; j < reference.length; j++) score += pcm[i + j] * reference[j]
    if (score > best) {
      best = score
      start = i
    }
  }
  assert.ok(best > 0)
  return start
}
function checkRays(read, sample) {
  for (const name of ['wide', 'close']) {
    const rays = sample.rays.filter((ray) => ray.instancePath === name)
    assert.equal(rays.length, 2)
    const [hit, miss] = rays
    assert.ok(hit.complete && miss.complete)
    assert.deepEqual(hit.direction, [0, 0, -2])
    assert.deepEqual(hit.unitDirection, [0, 0, -1])
    assert.equal(hit.hits.length, 1)
    near(hit.hits[0].distance, 2, 1e-7)
    assert.deepEqual(miss.hits, [])
    for (const ray of rays) assert.deepEqual(read({ view: name, frame: sample.frame, rayKey: ray.rayKey }).rays, [ray])
    assert.throws(() => read({ frame: sample.frame, rayKey: 'other direction' }), /ray not recorded/)
  }
}

test('没有任何视图或读者的生产者仍触发一次可解码提示音', async (t) => {
  const { read, outDir, movie } = await capture(project(process.cwd(), { soundOnly: true }), 0, 7)
  const { samples, cues } = read()
  assert.equal(new Set(samples.map((sample) => sample.evidence.image.sha256)).size, 1)
  assert.ok(samples.every((sample) => !sample.reads.length))
  assert.deepEqual(
    cues.map((c) => c.absoluteSample),
    [4000]
  )
  assert.equal(decodedTone(movie.mediaPath), 4000)
  t.diagnostic(outDir)
})

test('二维读者在变速、边界停顿和倒放时逐帧对齐。改名、重排和单改一根轨迹不影响另一根', async (t) => {
  const records = []
  for (const options of [
    {},
    { rename: true },
    { rename: true, changed: true },
    { reverseEvents: 'source' },
    { reverseEvents: 'mute' }
  ]) {
    const { read, outDir, movie } = await capture(project(process.cwd(), { rows: true, ...options }), 0, 14)
    const { samples, cues, events, manifest } = read({ object: 'rod' })
    assert.equal(samples.length, 15)
    const painted = [],
      seeds = []
    for (const sample of samples) {
      const f = sample.frame
      const phase = f < 3 ? f - 9 : f < 6 ? 2 * (f - 6) : f < 9 ? 0 : (f - 9) / 2
      const seconds = 2 + (options.reverseEvents ? -phase : phase) / 24
      const [state] = sample.states
      near(state.sourceSeconds, seconds)
      assert.equal(sample.reads.length, 1)
      assert.equal(sample.reads[0].instancePath, 'rod')
      const image = frame(sample)
      const text = (r, g, b) => r === 237 && g === 252 && b === 255
      near(center(pixels(image, 0, 128, 8, 13, text))[0], 66 + Math.round(96 * (seconds - 2)))
      seeds.push(center(pixels(image, 0, 128, 18, 22, text))[0])
      painted.push(center(pixels(image, 0, 128, 42, 47, text))[0])
    }
    if (options.reverseEvents === 'mute') {
      assert.equal(cues.length, 0)
      assert.equal(
        movie.probe.streams.some((s) => s.codecType === 'audio'),
        false
      )
    } else {
      assert.deepEqual(
        cues.map((c) => c.absoluteSample),
        [12000]
      )
      assert.equal(decodedTone(movie.mediaPath), 12000)
    }
    if (!options.reverseEvents)
      records.push({
        protected: {
          seeds,
          states: samples.map((s) => s.states),
          events,
          record: manifest.records.find((r) => r.object === 'rod')
        },
        painted
      })
    t.diagnostic(JSON.stringify({ outDir, ...options }))
  }
  assert.deepEqual(records[0], records[1])
  assert.deepEqual(records[1].protected, records[2].protected)
  assert.notDeepEqual(records[1].painted, records[2].painted)
  assert.ok(new Set(records[0].protected.seeds).size > 1)
})

test('两台固定机位从同一世界读探针与标注，原生换装和三种静态表面保持时间、投影和仅一次实响', async (t) => {
  for (const options of [
    {},
    { style: 'native', panel: 'model' },
    { style: 'native', panel: 'borrowed' },
    { panel: 'local' }
  ]) {
    const { read, outDir, movie } = await capture(project(process.cwd(), options))
    const { samples, cues, audioTracks } = read({ object: 'needle' })
    const [first, , contact] = samples
    near(first.states[0].sourceSeconds, 47 / 24)
    near(first.states[0].position[0], -1 / 6)
    assert.deepEqual(contact.states[0].events, [0])
    assert.equal(samples.length, 10)
    for (const sample of samples) {
      checkView(sample, 'wide', 5, 0)
      checkView(sample, 'close', 2.2, 320)
    }
    checkRays(read, contact)
    assert.deepEqual(
      cues.map((c) => c.absoluteSample),
      [756000]
    )
    assert.equal(audioTracks.length, 1)
    const start = decodedTone(movie.mediaPath)
    assert.equal(start, 4000)
    assert.doesNotMatch(readFileSync(join(outDir, 'hyperframes.log'), 'utf8'), /__renderSdk:theme-violation/)
    t.diagnostic(JSON.stringify({ options, outDir, start }))
  }
})

test('同一步穿过 10 mm 槽，侧向水滴在退出后可见并依源秒到期，删音轨无法通过实响核对', async (t) => {
  const { read, outDir, movie } = await capture(project(process.cwd(), { narrow: true }))
  const { samples, cues, events } = read()
  assert.deepEqual(
    events.map((e) => e.kind),
    ['enter', 'exit']
  )
  near(events[0].seconds, 2.0025)
  near(events[1].seconds, 2.005)
  assert.deepEqual(
    cues.map((c) => c.absoluteSample),
    [756240]
  )
  const start = decodedTone(movie.mediaPath)
  assert.equal(start, 4240)
  const silent = join(outDir, 'silent.mp4')
  execFileSync('ffmpeg', ['-v', 'error', '-i', movie.mediaPath, '-c:v', 'copy', '-an', silent])
  assert.throws(() => decodedTone(silent), /matches no streams/)
  assert.equal(read().cues[0].absoluteSample, 756240)
  const disabled = await capture(project(process.cwd(), { narrow: true, show: 'probe' }))
  const baseline = disabled.read().samples
  for (const [index, sample] of samples.entries()) {
    const visible = sample.frame >= 379 && sample.frame < 385
    assert.equal(sample.states[0].particles.length, Number(visible))
    assert.equal(baseline[index].evidence.image.sha256 === sample.evidence.image.sha256, !visible)
    for (const [view, depth, x0] of [
      ['wide', 5, 0],
      ['close', 2.2, 320]
    ]) {
      const drops = checkView(sample, view, depth, x0)
      if (!visible) {
        assert.equal(drops.length, 0)
        continue
      }
      const age = (sample.frame - 378) / 48 - 0.0025
      const [x, y] = center(drops)
      near(x, x0 + 160 + ((0.01 - age * 4) * scale) / depth, 1)
      near(y, 90 + (4.905 * age ** 2 * scale) / depth, 1)
      assert.equal(checkView(baseline[index], view, depth, x0).length, 0)
    }
  }
  t.diagnostic(JSON.stringify({ outDir, baseline: disabled.outDir, start }))
})

test('同一画面容纳两个对象与重叠的第二次播放，接续重播的声音按新输出窗映射', async (t) => {
  const dual = await capture(project(process.cwd(), { second: true, overlap: true, style: 'native' }), 376, 380)
  const {
    samples: [sample]
  } = dual.read({ frame: 378 })
  assert.deepEqual(
    sample.states.map((s) => [s.object, s.playbackId, s.sourceSeconds]),
    [
      ['needle', 'first', 2],
      ['weight', 'first', 2],
      ['needle', 'second', 0.375]
    ]
  )
  for (const view of ['wide', 'close']) {
    const reads = sample.reads.filter((r) => r.instancePath === view)
    assert.deepEqual(
      reads.map((r) => r.indices),
      [[0, 2], [1]]
    )
    assert.ok(reads.every((r) => r.view?.draws > 0))
  }
  const image = frame(sample)
  for (const [x0, depth] of [
    [0, 10],
    [320, 2.2]
  ]) {
    const green = pixels(image, x0, x0 + 320, 0, 90, (r, g, b) => g > 150 && r < 140 && b < 140)
    const [x, y] = center(green)
    near(x, x0 + 160 - scale / (3 * depth), 1)
    near(y, 90 - (scale * 0.56) / depth, 1)
  }
  assert.ok(pixels(image, 0, 40, 76, 104, probe).length > 0)
  const replay = await capture(project(process.cwd(), { replay: true }), 520, 525)
  assert.deepEqual(
    replay.read().cues.map((c) => [c.absoluteSample, c.localSample]),
    [
      [756000, null],
      [1044000, 4000]
    ]
  )
  assert.equal(decodedTone(replay.movie.mediaPath), 4000)
  t.diagnostic(JSON.stringify({ overlap: dual.outDir, replay: replay.outDir }))
})
