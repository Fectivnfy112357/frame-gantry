import { fileURLToPath } from 'node:url'
import test from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdirSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { normalizeAudio, AAC_ENCODE_HEADROOM_DB } from '../../packages/engine/postprocess/src/loudnorm.ts'

const root = fileURLToPath(new URL('../../', import.meta.url))
const dir = join(root, 'out/e2e/audio-tp')
const ff = (args: string[]) =>
  spawnSync('ffmpeg', ['-hide_banner', '-nostats', ...args], { encoding: 'utf8', timeout: 120000 })

function truePeak(file: string): number {
  const r = ff(['-i', file, '-af', 'loudnorm=print_format=json', '-f', 'null', '-'])
  const m = (r.stderr || '').match(/"input_tp"\s*:\s*"(-?[0-9.]+)"/)
  assert.ok(m, 'loudnorm 必须给 input_tp: ' + (r.stderr || '').slice(-300))
  return Number(m![1])
}

const plan = { fps: 24, durationFrames: 24, width: 320, height: 240, threshold: -1 }
void plan

test('AUDIO-TP 最终 MP4 的真峰值 ≤ -1.0 dBTP（编码前压到 ≤ -3.0，抵消 AAC 抬升）', async () => {
  rmSync(dir, { recursive: true, force: true })
  mkdirSync(dir, { recursive: true })
  const loud = join(dir, 'loud.wav')
  const normalized = join(dir, 'normalized.wav')
  const m4a = join(dir, 'final.m4a')
  // 必须是「稀疏瞬态」而不是连续正弦：连续正弦在 -16 LUFS 下峰值只有约 -13 dBTP，
  // limiter 根本不介入，断言会空过。每 0.5s 一个 40ms 满幅脉冲才会把峰值顶到天花板。
  const gen = ff([
    '-y',
    '-f',
    'lavfi',
    '-i',
    "aevalsrc='if(lt(mod(t,0.5),0.04),sin(2*PI*440*t),0)':s=48000:d=3",
    '-ac',
    '1',
    loud
  ])
  assert.equal(gen.status, 0, gen.stderr)
  const inputTp = truePeak(loud)
  assert.ok(inputTp > -1, '测试前提：声源必须够响（实测 ' + inputTp + ' dBTP）')

  await normalizeAudio(loud, normalized, { lufs: -16, truePeakDbtp: -1 })
  const preTp = truePeak(normalized)
  assert.ok(preTp <= -3.0 + 0.1, '编码前真峰值必须 ≤ -3.0 dBTP（实测 ' + preTp + '），余量=' + AAC_ENCODE_HEADROOM_DB)

  const enc = ff(['-y', '-i', normalized, '-c:a', 'aac', m4a])
  assert.equal(enc.status, 0, enc.stderr)
  const finalTp = truePeak(m4a)
  assert.ok(finalTp <= -1.0, '最终 MP4 真峰值必须 ≤ -1.0 dBTP（实测 ' + finalTp + '）')
})
