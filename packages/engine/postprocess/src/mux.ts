import { existsSync } from 'node:fs'
import { join } from 'node:path'
import type { EncodeSpec } from '@framegantry/schema'
import { mustRun } from './ffmpeg.ts'

export interface MuxInput {
  framesDir: string
  fps: number
  audio: string | null
  encodeSpec: EncodeSpec
  outFile: string
}

/** 封装：帧序列 + 可选音轨 → mp4。编码参数严格来自 encodeSpec（不改写）。 */
export async function mux(i: MuxInput): Promise<string> {
  const pattern = join(i.framesDir, 'frame_%06d.png')
  if (!existsSync(join(i.framesDir, 'frame_000001.png'))) throw new Error('E_NO_FRAMES: ' + i.framesDir)
  const args = ['-hide_banner', '-nostats', '-y', '-framerate', String(i.fps), '-i', pattern]
  if (i.audio) args.push('-i', i.audio)
  args.push('-c:v', 'libx264', '-pix_fmt', i.encodeSpec.pix_fmt, '-r', String(i.fps))
  args.push(
    '-colorspace',
    i.encodeSpec.colorMatrix,
    '-color_primaries',
    i.encodeSpec.colorPrimaries,
    '-color_trc',
    i.encodeSpec.colorTransfer
  )
  // ffmpeg 8 的 -color_* 是容器级提示，h264 还需写进码流（否则 ffprobe 读不到 primaries/transfer）
  args.push(
    '-x264-params',
    'colorprim=' +
      i.encodeSpec.colorPrimaries +
      ':transfer=' +
      i.encodeSpec.colorTransfer +
      ':colormatrix=' +
      i.encodeSpec.colorMatrix
  )
  if (i.audio && i.encodeSpec.streamLayout === 'video+audio') args.push('-c:a', 'aac', '-shortest')
  else args.push('-an')
  args.push(i.outFile)
  await mustRun('ffmpeg', args, { timeoutMs: 300000 })
  return i.outFile
}
