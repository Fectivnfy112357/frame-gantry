import test from 'node:test'
import assert from 'node:assert/strict'
import { mixFilterGraph, MixError } from '@framegantry/postprocess'

test('从音源中间开始预览，片内延迟独立于音源偏移', () => {
  const g = mixFilterGraph(
    [{ src: '/a.wav', sourceOffsetSeconds: 12, startSeconds: 1, durationSeconds: 3, fadeOutSeconds: 1 }],
    4
  )
  assert.match(
    g.filterComplex,
    /atrim=start=12:duration=3,asetpts=PTS-STARTPTS,volume=1,afade=t=out:st=2:d=1,adelay=delays=1000/
  )
  assert.throws(() => mixFilterGraph([{ src: '/a.wav', sourceOffsetSeconds: -1 }], 1), { code: 'E_MIX_TRACK' })
})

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
    g.filterComplex.startsWith('[0:a]atrim=duration=4,asetpts=PTS-STARTPTS,volume=1,afade=t=in:st=0:d=0.5[m0];'),
    g.filterComplex
  )
  assert.ok(
    g.filterComplex.includes(
      '[1:a]atrim=duration=4,asetpts=PTS-STARTPTS,volume=0.5,afade=t=out:st=3:d=1,adelay=delays=1250:all=1[m1]'
    ),
    g.filterComplex
  )
  assert.ok(
    g.filterComplex.endsWith(
      'amix=inputs=2:duration=longest:dropout_transition=0:normalize=0,aresample=48000,apad=whole_len=288000,atrim=end_sample=288000[aout]'
    ),
    g.filterComplex
  )
  assert.equal(g.label, 'aout')
})

test('UT-MIX-02 单轨走 anull（不引入 amix 的行为差异），且输入参数与轨数一致', () => {
  const g = mixFilterGraph([{ src: '/only.wav', durationSeconds: 2 }], 2)
  assert.ok(
    g.filterComplex.endsWith('[m0]anull,aresample=48000,apad=whole_len=96000,atrim=end_sample=96000[aout]'),
    g.filterComplex
  )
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
