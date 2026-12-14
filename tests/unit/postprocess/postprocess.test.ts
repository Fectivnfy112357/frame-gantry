import { fileURLToPath } from 'node:url'
import { execFileSync } from 'node:child_process'
import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { measureAudio, runTool, mustRun, audioArgs } from '@framegantry/postprocess'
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

test('归一化后首尾节拍仍在原采样位置，限幅器不引入前瞻延迟', async () => {
  mkdirSync(work, { recursive: true })
  const input = join(work, 'beats.wav')
  const output = join(work, 'beats-normalized.wav')
  execFileSync('ffmpeg', [
    '-v',
    'error',
    '-y',
    '-f',
    'lavfi',
    '-i',
    "aevalsrc='if(eq(mod(n,24000),12000),0.9,0.05*sin(2*PI*440*t))':s=48000:d=4",
    input
  ])
  await normalizeAudio(input, output, { lufs: -18, truePeakDbtp: -1 })
  const samples = execFileSync('ffmpeg', ['-v', 'error', '-i', output, '-f', 's16le', '-'])
  for (const beat of [12000, 180000]) {
    let peak = beat - 480
    for (let i = peak; i <= beat + 480; i++) {
      if (Math.abs(samples.readInt16LE(i * 2)) > Math.abs(samples.readInt16LE(peak * 2))) peak = i
    }
    assert.ok(Math.abs(peak - beat) <= 1, `beat ${beat} moved to ${peak}`)
  }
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

test('工具进程区分启动错误、超时、取消、退出状态及外部信号', async () => {
  const cmd = process.execPath
  const busy = ['-e', 'setInterval(()=>{},1000)']
  const missing = await runTool(join(root, 'out', 'missing-media-tool'), [])
  assert.match(missing.stderr, /ENOENT/)
  await assert.rejects(mustRun(cmd, busy, { timeoutMs: 50 }), /timed out after 50 ms/)
  const controller = new AbortController()
  const job = mustRun(cmd, busy, { signal: controller.signal })
  controller.abort()
  await assert.rejects(job, /cancelled/)
  await assert.rejects(mustRun(cmd, busy, { signal: controller.signal }), /cancelled before start/)
  await assert.rejects(mustRun(cmd, ['-e', 'process.exit(7)']), /exited with 7/)
  if (process.platform !== 'win32')
    await assert.rejects(mustRun(cmd, ['-e', "process.kill(process.pid,'SIGTERM')"]), /SIGTERM/)
})

test('文本跨块保留 UTF8，二进制按原字节送出且不积累文本', async () => {
  const cmd = process.execPath
  const text = await mustRun(cmd, [
    '-e',
    "const b=Buffer.from('测');process.stdout.write(b.subarray(0,1));setTimeout(()=>process.stdout.write(b.subarray(1)),25)"
  ])
  assert.equal(text.stdout, '测')
  const binary = ['-e', 'process.stdout.write(Buffer.from([0,255,128,10]))']
  const chunks: Buffer[] = []
  const result = await mustRun(cmd, binary, { onBytes: (chunk) => chunks.push(chunk) })
  assert.equal(result.stdout, '')
  assert.deepEqual(Buffer.concat(chunks), Buffer.from([0, 255, 128, 10]))
  await assert.rejects(
    mustRun(cmd, binary, {
      onBytes() {
        throw new Error('bad frame')
      }
    }),
    /bad frame/
  )
})

test('44.1 kHz 源文件可直接封装，未启用响度归一化时终片仍为 48 kHz', async () => {
  mkdirSync(work, { recursive: true })
  const src = join(work, 'source-44100.wav'),
    out = join(work, 'audio-target.mp4')
  await mustRun('ffmpeg', ['-v', 'error', '-y', '-i', tone, '-ar', '44100', '-t', '1', src])
  assert.equal((await probeMedia(src)).streams[0]?.sampleRate, 44100)
  await mustRun('ffmpeg', [
    '-v',
    'error',
    '-y',
    '-f',
    'lavfi',
    '-i',
    'color=s=64x64:r=24:d=1',
    '-i',
    src,
    ...audioArgs({ streamLayout: 'video+audio' } as Parameters<typeof audioArgs>[0], true),
    out
  ])
  assert.equal((await measureAudio(out)).sampleRate, 48000)
})
