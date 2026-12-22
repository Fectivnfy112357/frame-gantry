import test from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { selectAudioWindow, mixFilterGraph } from '@framegantry/postprocess'

test('局部混音先处理原包络再截取跨段尾音，窄槽提示不偏移，与整片 PCM 切片相同', () => {
  const tracks = [
    {
      src: "aevalsrc='if(eq(n,0),0.7,if(eq(n,2000),0.4,0))':s=48000:d=0.25",
      startSeconds: 377 / 24,
      durationSeconds: 0.25,
      fadeInSeconds: 0.08
    },
    { src: "aevalsrc='if(eq(n,0),0.6,0)':s=48000:d=0.25", startSeconds: 378.12 / 24, durationSeconds: 0.25 }
  ]
  function pcm(start: number) {
    const win = selectAudioWindow(tracks, 24, start, 426)
    const graph = mixFilterGraph(win.tracks, win.samples / 48000)
    const result = spawnSync(
      'ffmpeg',
      [
        '-v',
        'error',
        ...graph.inputs.flatMap((src) => ['-f', 'lavfi', '-i', src]),
        '-filter_complex',
        graph.filterComplex,
        '-map',
        '[aout]',
        '-ac',
        '1',
        '-f',
        's16le',
        '-'
      ],
      { maxBuffer: 4_000_000 }
    )
    assert.equal(result.status, 0, result.stderr.toString())
    assert.equal(result.stdout.length, win.samples * 2)
    return result.stdout
  }
  const local = pcm(378)
  assert.deepEqual(local, pcm(0).subarray(756000 * 2))
  assert.ok(local.readInt16LE(0) > 6000 && local.readInt16LE(0) < 7000)
  assert.ok(local.readInt16LE(240 * 2) > 19000)
  assert.equal(local.readInt16LE(239 * 2), 0)
  assert.equal(local.readInt16LE(2000 * 2), 0)
})

test('绝对半开窗保留首尾样本，独立封装只在末端补齐或截去一个样本', () => {
  const tracks = [756000 - 1, 756000, 852000 - 1, 852000].map((sample) => ({
    src: 'click',
    startSeconds: sample / 48000,
    durationSeconds: 1 / 48000
  }))
  assert.deepEqual(
    selectAudioWindow(tracks, 24, 378, 426).tracks.map((t) => t.startSeconds * 48000),
    [0, 95999]
  )
  assert.deepEqual(
    selectAudioWindow(tracks, 24, 426, 427).tracks.map((t) => t.startSeconds),
    [0]
  )
  const offsets = new Set<number>()
  for (let f = 1; f <= 29; f++) {
    const { from, to, endAdjustment, tracks } = selectAudioWindow([], 29, f, f + 4)
    assert.equal(from, Math.round((f * 48000) / 29))
    assert.equal(to, Math.round(((f + 4) * 48000) / 29))
    assert.equal(tracks.length, 0)
    offsets.add(endAdjustment)
  }
  assert.ok(offsets.size > 1)
  assert.throws(() => selectAudioWindow([], 24, 2, 2), /empty/)
  assert.throws(() => mixFilterGraph([{ src: 'click', sourceOffsetSamples: -1 }], 1), /E_MIX_TRACK/)
})
