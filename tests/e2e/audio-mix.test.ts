import test from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { resolve, join } from 'node:path'
import { PNG } from 'pngjs'
import { postprocess } from '@framegantry/postprocess'
import { runAssembly } from '@framegantry/sdk'
import { buildFixture } from '../helpers/assembly.ts'

test('SDK 一秒短片按帧数封口，主轨偏移和副轨延时可在成片听频中区分', async () => {
  const compiled = await buildFixture('three-24')
  const src = join(compiled.outDir, 'tones.wav')
  execFileSync('ffmpeg', [
    '-v',
    'error',
    '-f',
    'lavfi',
    '-i',
    'sine=frequency=440:duration=1:sample_rate=48000',
    '-f',
    'lavfi',
    '-i',
    'sine=frequency=880:duration=1:sample_rate=48000',
    '-filter_complex',
    '[0:a][1:a]concat=n=2:v=0:a=1',
    src
  ])
  const result = await runAssembly(
    { ...compiled, quality: { ...compiled.quality, audio: { src, lufs: -16, truePeakDbtp: -1.5, toleranceLu: 1 } } },
    {
      format: 'mp4',
      audioMix: {
        main: { sourceOffsetSeconds: 1, fadeOutSeconds: 0.3 },
        tracks: [{ src, startSeconds: 0.35, durationSeconds: 0.3 }]
      }
    }
  )
  assert.ok(result.outFile, JSON.stringify(result.verdicts))
  assert.ok(result.audio && Math.abs(result.audio.durationSec - 1) < 1 / 24)
  const amplitude = decodeAmplitude(result.outFile)
  assert.ok(amplitude(0.1, 880) > 0.01)
  assert.ok(amplitude(0.1, 440) < 0.01)
  assert.ok(amplitude(0.4, 440) > 0.01)
  assert.ok(amplitude(0.9, 880) < amplitude(0.1, 880) / 2)
})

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
  const amplitude = decodeAmplitude(outFile)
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

function decodeAmplitude(outFile: string) {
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
  return (start: number, hz: number) => {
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
}
