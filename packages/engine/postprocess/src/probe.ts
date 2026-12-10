import type { MediaProbe } from '@framegantry/schema'
import { mustRun } from './ffmpeg.ts'

/** ffprobe（X 类）：只做解析，不推导结论。 */
export async function probeMedia(path: string): Promise<MediaProbe> {
  const r = await mustRun('ffprobe', [
    '-hide_banner',
    '-v',
    'error',
    '-show_streams',
    '-show_format',
    '-of',
    'json',
    path
  ])
  const raw = JSON.parse(r.stdout) as {
    format?: { duration?: string; format_name?: string }
    streams?: Array<Record<string, unknown>>
  }
  const streams = (raw.streams ?? []).map((s, index) => ({
    index,
    codecType: (s.codec_type === 'audio' ? 'audio' : 'video') as 'video' | 'audio',
    codecName: String(s.codec_name ?? 'unknown'),
    width: s.width as number | undefined,
    height: s.height as number | undefined,
    avgFrameRate: s.avg_frame_rate as string | undefined,
    nbFrames: s.nb_frames !== undefined ? Number(s.nb_frames) : undefined,
    pixFmt: s.pix_fmt as string | undefined,
    colorPrimaries: s.color_primaries as string | undefined,
    colorTransfer: s.color_transfer as string | undefined,
    colorSpace: s.color_space as string | undefined,
    sampleRate: s.sample_rate !== undefined ? Number(s.sample_rate) : undefined,
    channels: s.channels as number | undefined
  }))
  return {
    format: {
      durationSec: Number(raw.format?.duration ?? 0),
      formatName: String(raw.format?.format_name ?? 'unknown')
    },
    streams
  }
}

/**
 * 解码后的真实帧数（`nb_read_frames`，不是容器自报）。
 * 段拼接的自检用它：`nb_frames == durationFrames` 差一帧就必须拒绝出片，
 * 不允许「差一帧也发片」——那是把时长错误留到成片里。
 */
export async function countFrames(path: string): Promise<number> {
  const r = await mustRun('ffprobe', [
    '-hide_banner',
    '-v',
    'error',
    '-select_streams',
    'v:0',
    '-count_frames',
    '-show_entries',
    'stream=nb_read_frames',
    '-of',
    'default=nokey=1:noprint_wrappers=1',
    path
  ])
  const n = Number.parseInt(r.stdout.trim(), 10)
  if (!Number.isFinite(n)) throw new Error('E_FRAME_COUNT_UNREADABLE: ' + path + ' → ' + JSON.stringify(r.stdout))
  return n
}
