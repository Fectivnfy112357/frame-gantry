import test from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import type { EncodeSpec } from '@framegantry/schema'
import { mkdirSync, mkdtempSync, rmSync, existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join, relative, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { PNG } from 'pngjs'
import { concatSegments, encodeFrames, ToolError } from '@framegantry/postprocess'

const root = fileURLToPath(new URL('../../', import.meta.url))

/**
 * 编码入口独立。
 * 给 180 帧目录 + fps=24 调 `encodeFrames`：`nb_frames == 180`、时长 7.5s ± 1 帧，
 * 且**不触发任何渲染**（没有起过宿主，所以这个目录里不该出现 hyperframes 日志）。
 * 这条与「单命令出片」「分段等价」互补：它证明的是编码这一半能单独成立。
 */
test('E2E-ENC 180 帧目录 → encodeFrames → nb_frames=180、7.5s、未触发渲染', async () => {
  const dir = join(root, 'out/e2e/encode-frames')
  rmSync(dir, { recursive: true, force: true })
  const framesDir = join(dir, 'frames')
  mkdirSync(framesDir, { recursive: true })
  for (let i = 1; i <= 180; i++) {
    const png = new PNG({ width: 64, height: 36 })
    for (let p = 0; p < png.data.length; p += 4) {
      png.data[p] = (i * 7) % 256
      png.data[p + 1] = 32
      png.data[p + 2] = 64
      png.data[p + 3] = 255
    }
    writeFileSync(join(framesDir, 'frame_' + String(i).padStart(6, '0') + '.png'), PNG.sync.write(png))
  }
  const outFile = join(dir, 'out.mp4')
  const film = await encodeFrames({
    fps: 24,
    framesDir,
    outFile,
    durationFrames: 180,
    encodeSpec: {
      codec: 'h264',
      pix_fmt: 'yuv420p',
      colorPrimaries: 'bt709',
      colorTransfer: 'bt709',
      colorMatrix: 'bt709',
      streamLayout: 'video'
    } as never
  })
  assert.equal(film.frames, 180)
  assert.ok(film.probe, 'probe must exist')
  const durationSec = film.probe?.format.durationSec ?? 0
  assert.ok(Math.abs(durationSec - 7.5) <= 1 / 24 + 1e-6, 'duration=' + String(durationSec))
  assert.equal(existsSync(join(dir, 'hyperframes.log')), false, 'encodeFrames must not render')
  assert.equal(film.status, 'unverified', '不裁阈值时出片状态一律 unverified')
})

/**
 * 反例（必须失败）：期望帧数与实际不符 → 拒绝出片，而不是「差一帧也发片」。
 */
test('GT-ENC-MISMATCH 帧数不符 → E_FRAMECOUNT_MISMATCH，不产出「差不多」的成片', async () => {
  const dir = join(root, 'out/e2e/encode-frames-mismatch')
  rmSync(dir, { recursive: true, force: true })
  const framesDir = join(dir, 'frames')
  mkdirSync(framesDir, { recursive: true })
  for (let i = 1; i <= 12; i++) {
    const png = new PNG({ width: 64, height: 36 })
    png.data.fill(128)
    writeFileSync(join(framesDir, 'frame_' + String(i).padStart(6, '0') + '.png'), PNG.sync.write(png))
  }
  await assert.rejects(
    () =>
      encodeFrames({
        fps: 24,
        framesDir,
        outFile: join(dir, 'out.mp4'),
        durationFrames: 13,
        encodeSpec: {
          codec: 'h264',
          pix_fmt: 'yuv420p',
          colorPrimaries: 'bt709',
          colorTransfer: 'bt709',
          colorMatrix: 'bt709',
          streamLayout: 'video'
        } as never
      }),
    /E_FRAMECOUNT_MISMATCH/
  )
  assert.equal(existsSync(join(dir, 'out.mp4')), false, 'a rejected film must never occupy the final path')
})

test('分段编码保留同一整片音轨、帧顺序和每帧时间，缺少所声明的音轨则拒绝', async () => {
  const work = join(root, 'out/e2e')
  mkdirSync(work, { recursive: true })
  const dir = mkdtempSync(join(work, 'segment-sound-'))
  try {
    const fps = 30_000 / 1001
    const levels = [30, 80, 130, 180, 230]
    const makeFrames = (name: string, values: number[]) => {
      const path = join(dir, name)
      mkdirSync(path)
      values.forEach((level, index) => {
        const frame = new PNG({ width: 32, height: 32 })
        frame.data.fill(level)
        for (let i = 3; i < frame.data.length; i += 4) frame.data[i] = 255
        writeFileSync(join(path, 'frame_' + String(index + 1).padStart(6, '0') + '.png'), PNG.sync.write(frame))
      })
      return path
    }
    const wholeDir = makeFrames('whole', levels)
    const segments = [
      { index: 0, dir: makeFrames('first', levels.slice(0, 1)), startFrame: 0, endFrame: 0, frames: 1 },
      { index: 1, dir: makeFrames('middle', levels.slice(1, 3)), startFrame: 1, endFrame: 2, frames: 2 },
      { index: 2, dir: makeFrames('last', levels.slice(3)), startFrame: 3, endFrame: 4, frames: 2 }
    ]
    const tone = join(dir, 'tone.wav')
    execFileSync('ffmpeg', [
      '-v',
      'error',
      '-f',
      'lavfi',
      '-i',
      'sine=frequency=440:duration=1:sample_rate=44100',
      tone
    ])
    const encodeSpec: EncodeSpec = {
      codec: 'h264',
      pix_fmt: 'yuv420p',
      colorPrimaries: 'bt709',
      colorTransfer: 'bt709',
      colorMatrix: 'bt709',
      streamLayout: 'video+audio'
    }
    const whole = join(dir, 'whole.mp4')
    const sliced = join(dir, 'sliced.mp4')
    const silent = join(dir, 'silent.mp4')
    const options = { fps, encodeSpec, durationFrames: levels.length }
    await encodeFrames({ ...options, framesDir: wholeDir, outFile: whole, audio: tone })
    const result = await encodeFrames({
      ...options,
      segments,
      outFile: relative(process.cwd(), sliced),
      audio: tone
    })
    assert.ok(result.probe?.streams.some((stream) => stream.codecType === 'audio'))
    await encodeFrames({ ...options, segments, outFile: silent, audio: null })

    const decode = (file: string, args: string[]) =>
      execFileSync('ffmpeg', ['-v', 'error', '-i', file, ...args, 'pipe:1'])
    const streams = (file: string) =>
      JSON.parse(execFileSync('ffprobe', ['-v', 'error', '-show_streams', '-of', 'json', file], { encoding: 'utf8' }))
        .streams
    const inspectVideo = (file: string) => {
      const gray = decode(file, ['-map', '0:v:0', '-pix_fmt', 'gray', '-f', 'rawvideo'])
      assert.equal(gray.length, 32 * 32 * levels.length)
      levels.forEach((level, index) => assert.ok(Math.abs(gray[index * 32 * 32 + 16 * 32 + 16]! - level) < 4))
      const video = streams(file)[0]
      const [numerator, denominator] = video.time_base.split('/').map(BigInt) as [bigint, bigint]
      const framePts = JSON.parse(
        execFileSync(
          'ffprobe',
          ['-v', 'error', '-select_streams', 'v:0', '-show_frames', '-show_entries', 'frame=pts', '-of', 'json', file],
          { encoding: 'utf8' }
        )
      ).frames
      assert.equal(framePts.length, levels.length)
      framePts.forEach(({ pts }: { pts: number }, index: number) =>
        assert.equal(BigInt(pts) * numerator * 30_000n, denominator * 1001n * BigInt(index), 'exact frame clock')
      )
    }
    for (const file of [whole, sliced, silent]) inspectVideo(file)
    const audio = streams(sliced)[1]
    assert.deepEqual(
      [audio.codec_type, audio.time_base, audio.start_pts, audio.duration_ts],
      ['audio', '1/48000', 0, Math.round((5 * 48000) / fps)]
    )
    const pcm = (file: string) => decode(file, ['-map', '0:a:0', '-f', 's16le'])
    const expectedPcm = pcm(whole)
    assert.ok(expectedPcm.some((byte) => byte !== 0))
    assert.deepEqual(pcm(sliced), expectedPcm)
    const target = { lufs: -28, truePeakDbtp: -1 }
    const gradedWhole = join(dir, 'normalized-whole.mp4')
    const gradedSlices = join(dir, 'normalized-sliced.mp4')
    await encodeFrames({ ...options, framesDir: wholeDir, outFile: gradedWhole, audio: tone, target })
    await encodeFrames({ ...options, segments, outFile: gradedSlices, audio: tone, target })
    assert.notDeepEqual(pcm(gradedWhole), expectedPcm, 'normalization actually changed the signal')
    assert.deepEqual(pcm(gradedSlices), pcm(gradedWhole))
    assert.equal(streams(silent).length, 1)
    await assert.rejects(
      encodeFrames({ ...options, segments, outFile: join(dir, 'missing.mp4'), audio: silent }),
      /E_MUX_AUDIO/
    )
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('拼接外部编码段前核对实际帧率和轨道时基，不假定调用方已统一', async () => {
  const work = join(root, 'out/e2e')
  mkdirSync(work, { recursive: true })
  const dir = mkdtempSync(join(work, 'external-segment-clock-'))
  try {
    const framesDir = join(dir, 'frames')
    mkdirSync(framesDir)
    const png = PNG.sync.write(new PNG({ width: 32, height: 32, fill: true }))
    for (let index = 1; index <= 8; index++) writeFileSync(join(framesDir, 'frame_00000' + index + '.png'), png)
    const encodeSpec: EncodeSpec = {
      codec: 'h264',
      pix_fmt: 'yuv420p',
      colorPrimaries: 'bt709',
      colorTransfer: 'bt709',
      colorMatrix: 'bt709',
      streamLayout: 'video'
    }
    const baseline = join(dir, '24.mp4')
    const wrongRate = join(dir, '30.mp4')
    const wrongClock = join(dir, '90khz.mp4')
    const fineClock = join(dir, '12mhz.mp4')
    const uneven = join(dir, 'uneven.mp4')
    const duplicate = join(dir, 'duplicate.mp4')
    await encodeFrames({ fps: 24, encodeSpec, framesDir, outFile: baseline, durationFrames: 8 })
    await encodeFrames({ fps: 30, encodeSpec, framesDir, outFile: wrongRate, durationFrames: 8 })
    execFileSync('ffmpeg', ['-v', 'error', '-i', baseline, '-c', 'copy', '-video_track_timescale', '90000', wrongClock])
    execFileSync('ffmpeg', [
      '-v',
      'error',
      '-i',
      baseline,
      '-c',
      'copy',
      '-video_track_timescale',
      '12000000',
      fineClock
    ])
    // Keep the stream header clock unchanged but shift one packet by half a frame.
    execFileSync('ffmpeg', [
      '-v',
      'error',
      '-i',
      baseline,
      '-c',
      'copy',
      '-bsf:v',
      'setts=pts=PTS+if(eq(N\\,1)\\,256\\,0)',
      uneven
    ])
    const headerClock = (path: string) =>
      execFileSync(
        'ffprobe',
        [
          '-v',
          'error',
          '-show_entries',
          'stream=r_frame_rate,avg_frame_rate,time_base,duration_ts,nb_frames',
          '-of',
          'csv=p=0',
          path
        ],
        { encoding: 'utf8' }
      )
    assert.equal(headerClock(uneven), headerClock(baseline))
    const packetPts = (path: string) =>
      execFileSync(
        'ffprobe',
        ['-v', 'error', '-select_streams', 'v:0', '-show_entries', 'packet=pts', '-of', 'csv=p=0', path],
        { encoding: 'utf8' }
      )
        .trim()
        .split('\n')
        .map(Number)
    const reordered = packetPts(baseline)
    assert.ok(
      reordered.some((pts, i) => i > 0 && pts < reordered[i - 1]!),
      'positive fixture actually uses B-frame reorder'
    )
    assert.equal(packetPts(uneven)[1], reordered[1]! + 256)
    execFileSync('ffmpeg', [
      '-v',
      'error',
      '-i',
      baseline,
      '-c',
      'copy',
      '-bsf:v',
      'setts=pts=if(eq(N\\,1)\\,' + reordered[2] + '\\,PTS)',
      duplicate
    ])
    assert.equal(headerClock(duplicate), headerClock(baseline))
    assert.equal(packetPts(duplicate)[1], packetPts(duplicate)[2])
    const outFile = join(dir, 'external.mp4')
    const input = { fps: 24, encodeSpec, audio: null, outFile }
    await assert.rejects(concatSegments({ ...input, segments: [baseline, wrongRate] }), /E_CONCAT_SEGMENT:.*frame rate/)
    await assert.rejects(concatSegments({ ...input, segments: [baseline, wrongClock] }), /E_CONCAT_SEGMENT:.*time base/)
    await assert.rejects(concatSegments({ ...input, segments: [baseline, uneven] }), /E_CONCAT_SEGMENT:.*presentation/)
    await assert.rejects(concatSegments({ ...input, segments: [baseline, duplicate] }), /E_CONCAT_SEGMENT:.*duplicate/)
    assert.deepEqual(
      [...packetPts(fineClock)].sort((a, b) => a - b),
      Array.from({ length: 8 }, (_, n) => n * 500_000)
    )
    await assert.rejects(concatSegments({ ...input, segments: [fineClock, fineClock] }), /E_CONCAT_CLOCK:.*4000000/)
    assert.equal(existsSync(outFile), false)
    assert.equal(existsSync(outFile + '.concat.txt'), false)
    await concatSegments({ ...input, segments: [baseline, baseline] })
    const pts = JSON.parse(
      execFileSync(
        'ffprobe',
        ['-v', 'error', '-select_streams', 'v:0', '-show_frames', '-show_entries', 'frame=pts', '-of', 'json', outFile],
        { encoding: 'utf8' }
      )
    ).frames
    assert.deepEqual(
      pts.map(({ pts }: { pts: number }) => pts),
      Array.from({ length: 16 }, (_, i) => i * 512)
    )
    for (const [numerator, denominator, fine] of [
      [24_000, 1001, false],
      [30_000, 1001, false],
      [25, 1, true]
    ] as const) {
      const fps = numerator / denominator
      const segment = join(dir, 'rate-' + numerator + '.mp4')
      await encodeFrames({ fps, encodeSpec, framesDir, outFile: segment, durationFrames: 8 })
      let source = segment
      if (fine) {
        source = join(dir, 'exact-fine.mp4')
        execFileSync('ffmpeg', [
          '-v',
          'error',
          '-i',
          segment,
          '-c',
          'copy',
          '-video_track_timescale',
          '12000000',
          source
        ])
      }
      await concatSegments({ ...input, fps, segments: [source, source] })
      const [n, d] = execFileSync(
        'ffprobe',
        ['-v', 'error', '-select_streams', 'v:0', '-show_entries', 'stream=time_base', '-of', 'csv=p=0', outFile],
        { encoding: 'utf8' }
      )
        .trim()
        .split('/')
        .map(BigInt) as [bigint, bigint]
      const actual = packetPts(outFile).sort((a, b) => a - b)
      assert.equal(actual.length, 16)
      actual.forEach((value, index) =>
        assert.equal(BigInt(value) * n * BigInt(numerator), d * BigInt(denominator) * BigInt(index))
      )
    }
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('同样数量、尺寸和命名的 PNG 在解码阶段损坏时保留原成片，修复后才替换', async () => {
  const work = join(root, 'out/e2e')
  mkdirSync(work, { recursive: true })
  const dir = mkdtempSync(join(work, 'film-atomic-'))
  try {
    const outFile = join(dir, 'out.mp4')
    const make = (name: string, colors: number[]) => {
      const folder = join(dir, name)
      mkdirSync(folder)
      for (const [i, value] of colors.entries()) {
        const frame = new PNG({ width: 32, height: 32 })
        frame.data.fill(value)
        for (let p = 3; p < frame.data.length; p += 4) frame.data[p] = 255
        writeFileSync(join(folder, 'frame_' + String(i + 1).padStart(6, '0') + '.png'), PNG.sync.write(frame))
      }
      return folder
    }
    const spec: EncodeSpec = {
      codec: 'h264',
      pix_fmt: 'yuv420p',
      colorPrimaries: 'bt709',
      colorTransfer: 'bt709',
      colorMatrix: 'bt709',
      streamLayout: 'video'
    }
    const options = { outFile, fps: 24, encodeSpec: spec }
    const old = make('old', [25, 80])
    const a = make('replacement-a', [120])
    const b = make('replacement-b', [200, 250])
    const success = await encodeFrames({ ...options, framesDir: old, durationFrames: 2 })
    assert.equal(success.outFile, outFile)
    const previous = readFileSync(outFile)
    const segments = [
      { index: 0, dir: a, startFrame: 0, endFrame: 0, frames: 1 },
      { index: 1, dir: b, startFrame: 1, endFrame: 2, frames: 2 }
    ]
    const secondFrame = join(b, 'frame_000002.png')
    const valid = readFileSync(secondFrame)
    const damaged = Buffer.from(valid)
    const data = damaged.indexOf('IDAT') + 4
    assert.ok(data > 4)
    // Keep the signature, IHDR, chunk lengths, total size and file name. Break
    // the compressed bytes of the second picture, not the frame inventory.
    damaged[data] = damaged[data + 1] = 0
    writeFileSync(secondFrame, damaged)
    await assert.rejects(
      () => encodeFrames({ ...options, segments, durationFrames: 3 }),
      (error) => error instanceof ToolError && /inflate|decoding|IDAT/i.test(error.stderr)
    )
    assert.deepEqual(readFileSync(outFile), previous, 'actual PNG decode failure must not replace the last valid film')
    writeFileSync(secondFrame, valid)
    assert.ok(!readdirSync(dir).some((name) => name.startsWith('.encode-')))
    const retry = await encodeFrames({ ...options, segments, durationFrames: 3 })
    assert.equal(retry.outFile, outFile)
    assert.equal(retry.frames, 3)
    assert.notDeepEqual(readFileSync(outFile), previous)
    assert.ok(!readdirSync(dir).some((name) => name.startsWith('.encode-')))
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('缺帧、非规范同号和有重叠的编码区间明确拒绝且保留原成片', async () => {
  mkdirSync('out/e2e', { recursive: true })
  const dir = mkdtempSync(resolve('out/e2e/encode-frame-inventory-'))
  try {
    const folder = join(dir, 'pictures')
    mkdirSync(folder)
    const png = PNG.sync.write(new PNG({ width: 32, height: 32, fill: true }))
    const frame = (name: string) => writeFileSync(join(folder, name), png)
    frame('frame_000001.png')
    frame('frame_000002.png')
    const options = {
      outFile: join(dir, 'movie.mp4'),
      framesDir: folder,
      fps: 24,
      durationFrames: 2,
      encodeSpec: {
        codec: 'h264',
        pix_fmt: 'yuv420p',
        colorPrimaries: 'bt709',
        colorTransfer: 'bt709',
        colorMatrix: 'bt709',
        streamLayout: 'video'
      } satisfies EncodeSpec
    }
    await encodeFrames(options)
    const before = readFileSync(options.outFile)
    frame('frame_2.png')
    await assert.rejects(encodeFrames(options), /E_FRAME_SEQUENCE/)
    rmSync(join(folder, 'frame_2.png'))
    const segment = { frames: 2, startFrame: 0, endFrame: 1, dir: folder }
    await assert.rejects(
      encodeFrames({
        ...options,
        segments: [
          { ...segment, index: 0 },
          { ...segment, index: 1 }
        ]
      }),
      /E_ENCODE_PARTITION/
    )
    rmSync(join(folder, 'frame_000002.png'))
    frame('frame_000003.png')
    await assert.rejects(encodeFrames(options), /E_FRAME_SEQUENCE/)
    assert.deepEqual(readFileSync(options.outFile), before)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})
