import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdirSync, rmSync, existsSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { PNG } from 'pngjs'
import { encodeFrames } from '@framegantry/postprocess'

const root = fileURLToPath(new URL('../../', import.meta.url))

/**
 * E2E-ENC：编码入口独立（B1）。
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
})
