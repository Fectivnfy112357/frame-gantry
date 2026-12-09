import type { AudioMeasurement } from '@framegantry/schema'
import { runTool, ToolError } from './ffmpeg.ts'

/**
 * 对**最终 mux 后的文件**解码复测（§3.8）：
 *  - 用 loudnorm 的 print_format=json 读 integrated LUFS / true peak
 *  - 用 silencedetect 读静音段
 * source 恒为 'decoded-final'：拿 input/output 估计值当结果会抛 E_ESTIMATE_AS_RESULT。
 */
export async function measureAudio(path: string): Promise<AudioMeasurement> {
  const loud = await runTool('ffmpeg', [
    '-hide_banner',
    '-nostats',
    '-i',
    path,
    '-af',
    'loudnorm=print_format=json',
    '-f',
    'null',
    '-'
  ])
  const json = loud.stderr.slice(loud.stderr.lastIndexOf('{'))
  const i = json.match(/"input_i"\s*:\s*"(-?[0-9.]+)"/)
  const tp = json.match(/"input_tp"\s*:\s*"(-?[0-9.]+)"/)
  if (!i || !tp) throw new ToolError('ffmpeg loudnorm (measure)', loud.code, loud.stderr)

  const sil = await runTool('ffmpeg', [
    '-hide_banner',
    '-nostats',
    '-i',
    path,
    '-af',
    'silencedetect=noise=-50dB:d=0.5',
    '-f',
    'null',
    '-'
  ])
  const silentRuns: Array<{ startSec: number; endSec: number }> = []
  const starts = [...sil.stderr.matchAll(/silence_start: ([0-9.]+)/g)].map((m) => Number(m[1]))
  const ends = [...sil.stderr.matchAll(/silence_end: ([0-9.]+)/g)].map((m) => Number(m[1]))
  for (const [k, s] of starts.entries()) silentRuns.push({ startSec: s, endSec: ends[k] ?? s })

  const probe = await runTool('ffprobe', [
    '-hide_banner',
    '-v',
    'error',
    '-select_streams',
    'a:0',
    '-show_entries',
    'stream=sample_rate,channels:format=duration',
    '-of',
    'json',
    path
  ])
  const meta = JSON.parse(probe.stdout || '{}') as {
    streams?: Array<{ sample_rate?: string; channels?: number }>
    format?: { duration?: string }
  }
  const durationSec = Number(meta.format?.duration ?? 0)
  const silentTotal = silentRuns.reduce((acc, r) => acc + Math.max(0, r.endSec - r.startSec), 0)

  return {
    source: 'decoded-final',
    integratedLufs: Number(i[1]),
    truePeakDbtp: Number(tp[1]),
    silenceRatio: durationSec > 0 ? silentTotal / durationSec : 0,
    silentRuns,
    sampleRate: Number(meta.streams?.[0]?.sample_rate ?? 0),
    channels: Number(meta.streams?.[0]?.channels ?? 0),
    durationSec
  }
}
