import { fileURLToPath } from 'node:url'
import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { measureAudio } from '@framegantry/postprocess'
import { normalizeAudio } from '@framegantry/postprocess'
import { probeMedia } from '@framegantry/postprocess'

const root = fileURLToPath(new URL('../../../', import.meta.url))
const work = join(root, 'out/pp')
const tone = join(root, 'tests/fixtures/assets/tone-1k-10s.wav')

test('UT-PP-02 解码复测必须标 decoded-final，且读的是最终文件而非 loudnorm 估计值', async () => {
  mkdirSync(work, { recursive: true })
  const a = await measureAudio(tone)
  assert.equal(a.source, 'decoded-final')
  assert.equal(a.sampleRate, 48000)
  assert.ok(a.integratedLufs < 0, '整合响度应是负值')
})

test('UT-PP-03 两遍 loudnorm + alimiter：处理后 LUFS 明显靠近目标', async () => {
  mkdirSync(work, { recursive: true })
  const quiet = join(work, 'quiet.wav')
  // 先做一个明显低于目标的素材（-30dB 增益）
  const { runTool } = await import('@framegantry/postprocess')
  const made = await runTool('ffmpeg', ['-hide_banner', '-nostats', '-y', '-i', tone, '-af', 'volume=0.05', quiet])
  assert.equal(made.code, 0, made.stderr)
  const before = await measureAudio(quiet)
  const out = join(work, 'norm.wav')
  await normalizeAudio(quiet, out, { lufs: -16, truePeakDbtp: -1 })
  const after = await measureAudio(out)
  assert.ok(
    after.integratedLufs > before.integratedLufs + 5,
    '处理后应显著提升: ' + before.integratedLufs.toFixed(2) + ' → ' + after.integratedLufs.toFixed(2)
  )
  assert.ok(after.truePeakDbtp <= -0.9, 'alimiter 必须把峰值压在 -1 dBTP 附近: ' + after.truePeakDbtp)
})

test('UT-PP-04 无声目标时不得偷偷处理（normalizeAudio 拒绝）', async () => {
  await assert.rejects(
    normalizeAudio(tone, join(work, 'never.wav'), { lufs: null, truePeakDbtp: null }),
    /E_NO_AUDIO_TARGET/
  )
})

test('UT-PP-05 ffprobe 解析出流与时长（X 类只解析不下结论）', async () => {
  const p = await probeMedia(tone)
  assert.ok(p.format.durationSec > 9.5)
  assert.equal(p.streams[0]?.codecType, 'audio')
  assert.equal(p.streams[0]?.sampleRate, 48000)
})
