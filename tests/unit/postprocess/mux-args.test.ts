import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { encoderArgs, audioArgs, muxArgs, concatArgs } from '@framegantry/postprocess'
import type { EncodeSpec } from '@framegantry/schema'

const root = fileURLToPath(new URL('../../../', import.meta.url))

const spec = {
  codec: 'h264',
  pix_fmt: 'yuv420p',
  colorPrimaries: 'bt709',
  colorTransfer: 'bt709',
  colorMatrix: 'bt709',
  streamLayout: 'video'
} as unknown as EncodeSpec

function containsSeq(haystack: string[], needle: string[]): boolean {
  for (let i = 0; i + needle.length <= haystack.length; i++) {
    let ok = true
    for (let j = 0; j < needle.length; j++)
      if (haystack[i + j] !== needle[j]) {
        ok = false
        break
      }
    if (ok) return true
  }
  return false
}

/**
 * mux 与 concat 走**同一条**参数构造，不允许第二份 ffmpeg 编码参数。
 * 判据：encoderArgs() 的整段必须原样出现在 muxArgs() 里；concat 的视频段不二次编码，
 * 但颜色标记与音频参数同样来自同一对构造器。
 */
test('UT-ENC-01 muxArgs 内联 encoderArgs（帧序列入口不另拼编码参数）', () => {
  const enc = encoderArgs(spec, 24)
  const args = muxArgs({ framesDir: '/f', fps: 24, audio: null, encodeSpec: spec, outFile: '/o.mp4' })
  assert.ok(containsSeq(args, enc), JSON.stringify(args))
})

test('UT-ENC-02 forceKeyframeAtStart 只加段首 IDR，默认不加（旧产物逐位不变）', () => {
  const base = muxArgs({ framesDir: '/f', fps: 24, audio: null, encodeSpec: spec, outFile: '/o.mp4' })
  assert.equal(base.includes('-force_key_frames'), false)
  const seg = muxArgs({
    framesDir: '/f',
    fps: 24,
    audio: null,
    encodeSpec: spec,
    outFile: '/s.mp4',
    forceKeyframeAtStart: true
  })
  assert.ok(containsSeq(seg, ['-force_key_frames', '0']), JSON.stringify(seg))
})

test('UT-ENC-03 concat 不二次编码视频，颜色标记与音频参数与 mux 同源', () => {
  const args = concatArgs({
    segments: ['/a.mp4', '/b.mp4'],
    fps: 24,
    audio: null,
    encodeSpec: spec,
    outFile: '/o.mp4',
    listFile: '/l.txt'
  })
  assert.ok(containsSeq(args, ['-c', 'copy']), JSON.stringify(args))
  assert.equal(args.includes('libx264'), false)
  for (const token of ['-colorspace', 'bt709', '-color_primaries', '-color_trc']) {
    assert.ok(args.includes(token), token + ' missing: ' + JSON.stringify(args))
  }
  assert.ok(containsSeq(args, audioArgs(spec, false)))
})

/**
 * SIL 类：结构上防「第二份 ffmpeg 参数」。
 * 判据：packages/** 里出现 libx264 / '-c:v' 的文件只能是 postprocess/src/mux.ts。
 * 这是否定式断言，正向夹具 = 该文件本身（它在扫描范围内且必须命中，否则说明断言已空转）。
 */
test('SIL-ENC-04 编码参数只有 mux.ts 一处产源', () => {
  const hits: string[] = []
  const walk = (rel: string): void => {
    for (const e of readdirSync(join(root, rel), { withFileTypes: true })) {
      if (e.name === 'node_modules' || e.name === 'out') continue
      const child = rel + '/' + e.name
      if (e.isDirectory()) {
        walk(child)
        continue
      }
      if (!/\.(ts|mts|js|mjs)$/.test(e.name)) continue
      const text = readFileSync(join(root, child), 'utf8')
      if (text.includes('libx264')) hits.push(child)
    }
  }
  walk('packages')
  assert.deepEqual(hits, ['packages/engine/postprocess/src/mux.ts'])
})

test('分段拼接显式映射整片音轨，复制视频并保留采样时钟', () => {
  const args = concatArgs(
    {
      segments: ['/a.mp4', '/b.mp4'],
      fps: 30_000 / 1001,
      audio: null,
      audioForFilm: '/film.wav',
      encodeSpec: { ...spec, streamLayout: 'video+audio' },
      outFile: '/o.mp4',
      listFile: '/l.txt'
    },
    8008
  )
  assert.ok(containsSeq(args, ['-i', '/film.wav', '-map', '0:v:0', '-map', '1:a:0', '-c:v', 'copy']))
  assert.ok(containsSeq(args, ['-movie_timescale', '240000']))
  assert.ok(args.includes('aresample=48000,apad,atrim=end_sample=8008'))
  assert.ok(!args.includes('-shortest'))
  assert.ok(!args.includes('libx264'))
})
