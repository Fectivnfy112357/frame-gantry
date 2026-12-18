import test from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { resolve, join } from 'node:path'
import { PNG } from 'pngjs'
import { mixFilterGraph, mux, postprocess } from '@framegantry/postprocess'

test('E2E-MIX-01 解码成片验证双轨起止、响度处理和尾部时长', async () => {
  mkdirSync('out/e2e', { recursive: true })
  const dir = mkdtempSync(resolve('out/e2e/mix-'))
  const png = PNG.sync.write(new PNG({ width: 64, height: 36, fill: true }))
  for (let i = 1; i <= 72; i++) writeFileSync(join(dir, 'frame_' + String(i).padStart(6, '0') + '.png'), png)
  function tone(freq: number) {
    const src = join(dir, freq + '.wav')
    execFileSync('ffmpeg', [
      '-loglevel',
      'error',
      '-f',
      'lavfi',
      '-i',
      'sine=frequency=' + freq + ':duration=4:sample_rate=48000',
      src
    ])
    return src
  }
  const a = tone(440),
    b = tone(880)
  const outFile = join(dir, 'film.mp4')
  const result = await postprocess({
    framesDir: dir,
    fps: 24,
    audio: a,
    audioTracks: [
      { src: a, durationSeconds: 1.5 },
      { src: b, startSeconds: 1, durationSeconds: 1.5 }
    ],
    mixDurationSeconds: 3,
    target: { lufs: -18, truePeakDbtp: -2 },
    outFile,
    encodeSpec: {
      codec: 'h264',
      pix_fmt: 'yuv420p',
      colorPrimaries: 'bt709',
      colorTransfer: 'bt709',
      colorMatrix: 'bt709',
      streamLayout: 'video+audio'
    }
  })
  assert.equal(result.audioError, null)
  assert.equal(result.audio?.source, 'decoded-final')
  assert.ok(Math.abs(result.probe.format.durationSec - 3) < 1 / 24)
  assertMuxClock(outFile, 72, 3)
  const pcm = execFileSync('ffmpeg', [
    '-loglevel',
    'error',
    '-i',
    outFile,
    '-vn',
    '-ac',
    '1',
    '-ar',
    '48000',
    '-f',
    'f32le',
    'pipe:1'
  ])
  const amplitude = (start: number, hz: number) => {
    let x = 0,
      y = 0
    for (let i = 0; i < 4800; i++) {
      const theta = (2 * Math.PI * hz * i) / 48000
      const value = pcm.readFloatLE(4 * (Math.round(start * 48000) + i))
      x += value * Math.cos(theta)
      y += value * Math.sin(theta)
    }
    return Math.hypot(x, y) / 2400
  }
  for (const [t, first, second] of [
    [0.4, true, false],
    [1.2, true, true],
    [2, false, true],
    [2.8, false, false]
  ] as const) {
    assert.equal(amplitude(t, 440) > 0.01, first, '440Hz ' + t)
    assert.equal(amplitude(t, 880) > 0.01, second, '880Hz ' + t)
  }
})

test('轨道以统一采样时钟定位，48 kHz 和 44.1 kHz 脉冲没有毫秒取整误差', () => {
  mkdirSync('out/e2e', { recursive: true })
  const dir = mkdtempSync(resolve('out/e2e/mix-clock-'))
  try {
    const pulse = (rate: number) => {
      const src = join(dir, rate + '.wav')
      const pcm = Buffer.alloc((2 * rate) / 10)
      pcm.writeInt16LE(16384, 0)
      execFileSync(
        'ffmpeg',
        ['-loglevel', 'error', '-f', 's16le', '-ar', String(rate), '-ac', '1', '-i', 'pipe:0', src],
        { input: pcm }
      )
      return src
    }
    const a = pulse(48000),
      b = pulse(44100)
    // Test the exact filter graph postprocess passes to FFmpeg, before AAC delay or ringing.
    const graph = mixFilterGraph(
      [
        { src: a, startSeconds: 0.5025 },
        { src: b, startSeconds: 0.7525 }
      ],
      1
    )
    const decoded = execFileSync('ffmpeg', [
      '-loglevel',
      'error',
      '-i',
      a,
      '-i',
      b,
      '-filter_complex',
      graph.filterComplex,
      '-map',
      '[' + graph.label + ']',
      '-ar',
      '48000',
      '-ac',
      '1',
      '-f',
      's16le',
      'pipe:1'
    ])
    assert.equal(decoded.length / 2, 48000)
    const strongest = (begin: number, end: number) => {
      let peak = 0,
        at = -1
      for (let i = begin; i < end; i++) {
        const v = Math.abs(decoded.readInt16LE(i * 2))
        if (v > peak) {
          peak = v
          at = i
        }
      }
      assert.ok(peak > 5000)
      return at
    }
    assert.deepEqual([strongest(24060, 24200), strongest(36060, 36200)], [24120, 36120])
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

function assertMuxClock(file: string, frames: number, duration: number) {
  const rows = JSON.parse(
    execFileSync(
      'ffprobe',
      [
        '-v',
        'error',
        '-show_entries',
        'stream=codec_type,nb_frames,duration_ts,duration,time_base',
        '-of',
        'json',
        file
      ],
      { encoding: 'utf8' }
    )
  ).streams
  const video = rows.find(({ codec_type }: { codec_type: string }) => codec_type === 'video')
  const audio = rows.find(({ codec_type }: { codec_type: string }) => codec_type === 'audio')
  assert.equal(Number(video.nb_frames), frames)
  assert.equal(Number(video.duration), duration)
  assert.equal(audio.time_base, '1/48000')
  assert.equal(audio.duration_ts, duration * 48000, 'mux audio ends on the video sample boundary')
}

test('成片音轨以视频帧数封尾，而非较短或较长的混音区间', async () => {
  mkdirSync('out/e2e', { recursive: true })
  const dir = mkdtempSync(resolve('out/e2e/mix-mux-clock-'))
  const png = PNG.sync.write(new PNG({ width: 64, height: 36, fill: true }))
  for (let i = 1; i <= 30; i++) writeFileSync(join(dir, 'frame_' + String(i).padStart(6, '0') + '.png'), png)
  const src = join(dir, 'tone.wav')
  execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'sine=frequency=440:duration=2:sample_rate=44100', src])
  for (const mixDurationSeconds of [0.75, 1.75]) {
    const outFile = join(dir, 'mix-' + mixDurationSeconds + '.mp4')
    const result = await postprocess({
      framesDir: dir,
      fps: 24,
      audio: src,
      audioTracks: [{ src }],
      mixDurationSeconds,
      target: { lufs: null, truePeakDbtp: null },
      outFile,
      encodeSpec: {
        codec: 'h264',
        pix_fmt: 'yuv420p',
        colorPrimaries: 'bt709',
        colorTransfer: 'bt709',
        colorMatrix: 'bt709',
        streamLayout: 'video+audio'
      }
    })
    assert.equal(result.audioError, null)
    assertMuxClock(outFile, 30, 1.25)
    const pcm = execFileSync('ffmpeg', ['-v', 'error', '-i', outFile, '-vn', '-ac', '1', '-f', 's16le', 'pipe:1'])
    const peak = (from: number) => {
      let max = 0
      for (let i = from; i < from + 2048; i++) max = Math.max(max, Math.abs(pcm.readInt16LE(i * 2)))
      return max
    }
    assert.ok(peak(24000) > 1000, 'the original tone is not silenced')
    if (mixDurationSeconds < 1.25) assert.equal(peak(48000), 0, 'missing tail is filled with silence')
    else assert.ok(peak(48000) > 1000, 'long mix audibly continues through the retained tail')
  }
})

test('一帧 MP4 保留精确 AAC 样本终点及独立的视频时间基', async () => {
  mkdirSync('out/e2e', { recursive: true })
  const dir = mkdtempSync(resolve('out/e2e/mux-short-clock-'))
  writeFileSync(join(dir, 'frame_000001.png'), PNG.sync.write(new PNG({ width: 64, height: 36, fill: true })))
  const src = join(dir, 'tone.wav')
  execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'sine=frequency=440:duration=0.1:sample_rate=44100', src])
  for (const [fps, samples, videoRate] of [
    [24, 2000, '24/1'],
    [30, 1600, '30/1'],
    [29.97, 1602, '2997/100'],
    [60, 800, '60/1'],
    [23.976, 2002, '2997/125']
  ] as const) {
    const outFile = join(dir, 'frame-' + fps + '.mp4')
    await mux({
      framesDir: dir,
      fps,
      audio: src,
      outFile,
      encodeSpec: {
        codec: 'h264',
        pix_fmt: 'yuv420p',
        colorPrimaries: 'bt709',
        colorTransfer: 'bt709',
        colorMatrix: 'bt709',
        streamLayout: 'video+audio'
      }
    })
    const rows = JSON.parse(
      execFileSync(
        'ffprobe',
        [
          '-v',
          'error',
          '-show_entries',
          'stream=codec_type,nb_frames,start_pts,duration_ts,r_frame_rate,time_base',
          '-of',
          'json',
          outFile
        ],
        { encoding: 'utf8' }
      )
    ).streams
    const video = rows.find(({ codec_type }: { codec_type: string }) => codec_type === 'video')
    const audio = rows.find(({ codec_type }: { codec_type: string }) => codec_type === 'audio')
    assert.equal(Number(video.nb_frames), 1)
    assert.equal(video.r_frame_rate, videoRate)
    const [fpsNumerator, fpsDenominator] = videoRate.split('/').map(BigInt) as [bigint, bigint]
    const [tickNumerator, tickDenominator] = video.time_base.split('/').map(BigInt) as [bigint, bigint]
    assert.equal(BigInt(video.duration_ts) * tickNumerator * fpsNumerator, tickDenominator * fpsDenominator)
    assert.equal(audio.time_base, '1/48000')
    assert.equal(audio.start_pts, 0)
    assert.equal(audio.duration_ts, samples, 'exact audio duration at ' + fps + ' fps')
  }
})

test('30000/1001 的五张实际编码图像使 48 kHz AAC 在 8,008 个有效样本结束', async () => {
  mkdirSync('out/e2e', { recursive: true })
  const dir = mkdtempSync(resolve('out/e2e/ntsc-clock-'))
  try {
    const png = PNG.sync.write(new PNG({ width: 64, height: 36, fill: true }))
    for (let n = 1; n <= 5; n++) writeFileSync(join(dir, 'frame_' + String(n).padStart(6, '0') + '.png'), png)
    const src = join(dir, 'tone.wav')
    execFileSync('ffmpeg', [
      '-v',
      'error',
      '-f',
      'lavfi',
      '-i',
      'sine=frequency=977:duration=0.2:sample_rate=48000',
      src
    ])
    const file = join(dir, 'ntsc.mp4')
    const { encodeFrames } = await import('@framegantry/postprocess')
    await encodeFrames({
      fps: 30_000 / 1001,
      framesDir: dir,
      durationFrames: 5,
      outFile: file,
      audioTracks: [{ src }],
      encodeSpec: {
        codec: 'h264',
        pix_fmt: 'yuv420p',
        colorPrimaries: 'bt709',
        colorTransfer: 'bt709',
        colorMatrix: 'bt709',
        streamLayout: 'video+audio'
      }
    })
    const { streams, frames } = JSON.parse(
      execFileSync(
        'ffprobe',
        [
          '-v',
          'error',
          '-show_streams',
          '-show_frames',
          '-show_entries',
          'stream=codec_type,avg_frame_rate,time_base,duration_ts,start_pts:frame=media_type,best_effort_timestamp',
          '-of',
          'json',
          file
        ],
        { encoding: 'utf8' }
      )
    )
    assert.equal(streams[0].avg_frame_rate, '30000/1001')
    const [n, d] = streams[0].time_base.split('/').map(BigInt)
    const pictured = frames.filter((frame: { media_type: string }) => frame.media_type === 'video')
    assert.equal(pictured.length, 5)
    pictured.forEach((frame: { best_effort_timestamp: number }, i: number) =>
      assert.equal(BigInt(frame.best_effort_timestamp) * n * 30_000n, BigInt(i) * d * 1001n)
    )
    assert.equal(streams[1].time_base, '1/48000')
    assert.equal(streams[1].start_pts, 0)
    assert.equal(streams[1].duration_ts, 8008)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})
