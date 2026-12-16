import test from 'node:test'
import { spawnSync } from 'node:child_process'
import assert from 'node:assert/strict'
import { mixFilterGraph, MixError } from '@framegantry/postprocess'

/** 音频原语的 ffmpeg 落值：混音图按声明顺序拼、非法输入显式失败。 */

test('UT-MIX-01 多轨混音图：每轨先增益/淡入淡出/延迟，再 amix，顺序即声明顺序', () => {
  const g = mixFilterGraph(
    [
      { src: '/a.wav', startSeconds: 0, durationSeconds: 4, gain: 1, fadeInSeconds: 0.5 },
      { src: '/b.wav', startSeconds: 1.25, durationSeconds: 4, gain: 0.5, fadeOutSeconds: 1 }
    ],
    6
  )
  assert.deepEqual(g.inputs, ['/a.wav', '/b.wav'])
  assert.ok(
    g.filterComplex.startsWith(
      '[0:a]asetpts=PTS-STARTPTS,aresample=48000,atrim=end_sample=192000,volume=1,afade=t=in:st=0:d=0.5[m0];'
    ),
    g.filterComplex
  )
  assert.ok(
    g.filterComplex.includes(
      '[1:a]asetpts=PTS-STARTPTS,aresample=48000,atrim=end_sample=192000,volume=0.5,afade=t=out:st=3:d=1,adelay=delays=60000S:all=1[m1]'
    ),
    g.filterComplex
  )
  assert.ok(
    g.filterComplex.endsWith(
      'amix=inputs=2:duration=longest:dropout_transition=0:normalize=0,apad=whole_len=288000,atrim=end_sample=288000[aout]'
    ),
    g.filterComplex
  )
  assert.equal(g.label, 'aout')
})

test('UT-MIX-02 单轨走 anull（不引入 amix 的行为差异），且输入参数与轨数一致', () => {
  const g = mixFilterGraph([{ src: '/only.wav', durationSeconds: 2 }], 2)
  assert.ok(g.filterComplex.endsWith('[m0]anull,apad=whole_len=96000,atrim=end_sample=96000[aout]'), g.filterComplex)
  assert.deepEqual(g.inputs, ['/only.wav'])
})

test('UT-MIX-03 非法输入显式失败：空轨、负增益、淡入淡出越界、非法时长', () => {
  const code = (fn: () => unknown): string => {
    try {
      fn()
    } catch (err) {
      return (err as MixError).code
    }
    return 'NO_THROW'
  }
  assert.equal(
    code(() => mixFilterGraph([], 1)),
    'E_MIX_EMPTY'
  )
  assert.equal(
    code(() => mixFilterGraph([{ src: '/a.wav', gain: -1 }], 1)),
    'E_MIX_GAIN'
  )
  assert.equal(
    code(() => mixFilterGraph([{ src: '/a.wav', durationSeconds: 1, fadeInSeconds: 0.8, fadeOutSeconds: 0.5 }], 1)),
    'E_MIX_FADE_OVERLAP'
  )
  assert.equal(
    code(() => mixFilterGraph([{ src: '' }], 1)),
    'E_MIX_TRACK'
  )
  assert.equal(
    code(() => mixFilterGraph([{ src: '/a.wav' }], 0)),
    'E_MIX_DURATION'
  )
})

test('延迟在输出采样率上一次取整，不接受无法表示的轨道位置', () => {
  const spec = [{ src: '/a.wav', startSeconds: 0.5025 }]
  const g = mixFilterGraph(spec, 1)
  assert.match(g.filterComplex, /aresample=48000,atrim=end_sample=48000,volume=1,adelay=delays=24120S:all=1/)
  assert.throws(() => mixFilterGraph([{ src: '/a.wav', startSeconds: Number.MAX_VALUE }], 1), /E_MIX_TRACK/)
  assert.throws(() => mixFilterGraph([{ src: '/a.wav', durationSeconds: Number.MAX_VALUE }], 1), /E_MIX_TRACK/)
  assert.throws(() => mixFilterGraph([{ src: '/a.wav', durationSeconds: 1e-10 }], 1), /E_MIX_TRACK/)
})

test('FFmpeg PCM 在共用整数样本边界立即换轨，并保留有意留白', () => {
  const capture = (start: number, end: number, nextStart: number, sourceRate: number) => {
    const { filterComplex, label } = mixFilterGraph(
      [
        { src: 'first', startSeconds: start, durationSeconds: end - start },
        { src: 'next', startSeconds: nextStart, durationSeconds: 0.15 }
      ],
      0.3
    )
    const run = spawnSync('ffmpeg', [
      '-v',
      'error',
      '-f',
      'lavfi',
      '-i',
      'aevalsrc=0.4:s=' + sourceRate + ':d=0.4',
      '-f',
      'lavfi',
      '-i',
      'aevalsrc=0.3:s=48000:d=0.4',
      '-filter_complex',
      filterComplex,
      '-map',
      '[' + label + ']',
      '-c:a',
      'pcm_s16le',
      '-f',
      's16le',
      'pipe:1'
    ])
    assert.ifError(run.error)
    assert.equal(run.status, 0, String(run.stderr))
    assert.equal(run.stdout.length, 14400 * 2)
    return (lo: number, hi: number) => Array.from({ length: hi - lo }, (_, i) => run.stdout.readInt16LE((i + lo) * 2))
  }
  assert.deepEqual(capture(0, 0.1, 0.1, 48000)(4798, 4803), [13107, 13107, 9830, 9830, 9830])
  assert.deepEqual(capture(0.00001, 0.10002, 0.10002, 48000)(4798, 4804), [13107, 13107, 13107, 9830, 9830, 9830])
  assert.deepEqual(capture(0.00002, 0.10003, 0.10003, 48000)(4799, 4805), [13107, 13107, 9830, 9830, 9830, 9830])
  assert.deepEqual(capture(0.00001, 0.10002, 0.10002, 44100)(4798, 4804), [13107, 13107, 13107, 9830, 9830, 9830])
  assert.deepEqual(capture(0.00001, 0.10002, 0.1000625, 44100)(4799, 4806), [13107, 13107, 0, 0, 9830, 9830, 9830])
})
