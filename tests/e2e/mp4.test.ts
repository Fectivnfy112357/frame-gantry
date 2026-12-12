import test from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdtempSync, mkdirSync } from 'node:fs'
import { resolve, join } from 'node:path'
test('E2E-ASM-MP4-01 装配输出 MP4 并独立解码核对帧数与尺寸', () => {
  mkdirSync('out', { recursive: true })
  const out = mkdtempSync(resolve('out/asm-mp4-'))
  const result = spawnSync(
    process.execPath,
    [
      'packages/sdk/cli/src/index.ts',
      'render',
      '--assembly',
      'tests/fixtures/assemblies/contract-a.json',
      '--out',
      out,
      '--format',
      'mp4',
      '--json'
    ],
    { encoding: 'utf8' }
  )
  assert.equal(result.status, 12, result.stderr)
  const payload = JSON.parse(result.stdout)
  assert.equal(payload.outFile, join(out, 'out.mp4'))
  const probe = spawnSync(
    'ffprobe',
    ['-v', 'error', '-count_frames', '-show_streams', '-of', 'json', payload.outFile],
    { encoding: 'utf8' }
  )
  assert.equal(probe.status, 0, probe.stderr)
  const [video] = JSON.parse(probe.stdout).streams
  assert.deepEqual(
    [video.codec_name, video.width, video.height, video.nb_read_frames, video.r_frame_rate],
    ['h264', 320, 240, '4', '24/1']
  )
})
