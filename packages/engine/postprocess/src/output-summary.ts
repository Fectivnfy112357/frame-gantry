/**
 * 输出摘要与裁剪/PTS 对账（QP4-01 的 postprocess 段）。
 *
 * 它只回答「成片里实际是什么」：字节摘要、解码帧数、真实 PTS 间隔、声明输出尺寸与实际尺寸。
 *  - 解码帧数与容器自报分开存：容器自报可以错，解码数是实测；
 *  - PTS 用 best_effort_timestamp_time（与 M 的 media.py 同字段），不把 fps 反推当时间基；
 *  - 裁剪对账缺一边就是 unknown —— 「未知」不写成「不匹配」。
 */
import { createHash } from 'node:crypto'
import { createReadStream, existsSync } from 'node:fs'
import type { OutputSummaryValue } from '@framegantry/schema/internal'
import { mustRun } from './ffmpeg.ts'
import { countFrames, probeMedia } from './probe.ts'

/** 视频轨的逐帧时间（秒）。ffprobe 缺失或不可读时返回 null，不填 0。 */
export async function probeFrameTimes(path: string): Promise<OutputSummaryValue['pts']> {
  const r = await mustRun('ffprobe', [
    '-hide_banner',
    '-v',
    'error',
    '-select_streams',
    'v:0',
    '-show_entries',
    'frame=best_effort_timestamp_time',
    '-of',
    'csv=p=0',
    path
  ])
  const times = r.stdout
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line.length > 0 && line !== 'N/A')
    .map((line) => Number.parseFloat(line.split(',')[0] as string))
    .filter((v) => Number.isFinite(v))
  if (times.length === 0) return null
  const first = times[0] as number
  const last = times[times.length - 1] as number
  const shifted = times.map((t) => t - first)
  const steps: number[] = []
  for (let i = 1; i < shifted.length; i++) steps.push((shifted[i] as number) - (shifted[i - 1] as number))
  const min = steps.length > 0 ? Math.min(...steps) : null
  const max = steps.length > 0 ? Math.max(...steps) : null
  // 「等距」按 1 ms 容差判：容器时基量化会让相邻步长差 1e-6 s 量级（实测 0.041666 vs 0.041667），
  // 用 1e-6 判会把每一条 CFR 片都写成「非等距」。1 ms 仍远小于 240fps 的帧距（4.17 ms），真 VFR 判得出。
  const uniform = min !== null && max !== null && max - min <= 1e-3
  return {
    count: times.length,
    firstSec: 0,
    lastSec: last - first,
    uniform,
    minStepSec: min,
    maxStepSec: max
  }
}

/** 文件字节摘要（流式，不整读）。 */
export async function fileDigest(path: string): Promise<string | null> {
  if (!existsSync(path)) return null
  const hash = createHash('sha256')
  await new Promise<void>((resolve, reject) => {
    const stream = createReadStream(path)
    stream.on('data', (chunk) => hash.update(chunk))
    stream.on('end', () => resolve())
    stream.on('error', reject)
  })
  return hash.digest('hex')
}

export interface OutputSummaryInput {
  mediaPath: string
  declared: { fps: number; durationFrames: number; outputWidth: number; outputHeight: number }
}

/**
 * 成片摘要 + 裁剪/PTS 对账。任一实测项失败都只把该项写成 null 并留 note，
 * 不让「量不到」变成「量为 0」。
 */
export async function summarizeOutput(i: OutputSummaryInput): Promise<OutputSummaryValue> {
  const notes: string[] = []
  let decoded: number | null = null
  try {
    decoded = await countFrames(i.mediaPath)
  } catch (err) {
    notes.push('decoded frame count unreadable: ' + (err instanceof Error ? err.message : String(err)))
  }
  const probe = await probeMedia(i.mediaPath)
  const video = probe.streams.find((s) => s.codecType === 'video')
  const containerCount = video?.nbFrames ?? null
  let pts: OutputSummaryValue['pts'] = null
  try {
    pts = await probeFrameTimes(i.mediaPath)
  } catch (err) {
    notes.push('frame times unreadable: ' + (err instanceof Error ? err.message : String(err)))
  }
  const digest = await fileDigest(i.mediaPath)
  const actual: [number, number] | null =
    video?.width !== undefined && video?.height !== undefined ? [video.width, video.height] : null
  const declared: [number, number] = [i.declared.outputWidth, i.declared.outputHeight]
  const cropStatus: OutputSummaryValue['crop']['status'] =
    actual === null ? 'unknown' : actual[0] === declared[0] && actual[1] === declared[1] ? 'match' : 'mismatch'
  return {
    mediaDigest: digest,
    mediaBytes: video === undefined ? null : digest === null ? null : await sizeOf(i.mediaPath),
    fps: i.declared.fps,
    decodedFrameCount: decoded,
    containerFrameCount: containerCount,
    durationSec: probe.format.durationSec > 0 ? probe.format.durationSec : null,
    pts,
    crop: {
      declared,
      actual,
      status: cropStatus,
      note: notes.length > 0 ? notes.join('; ') : null
    }
  }
}

async function sizeOf(path: string): Promise<number | null> {
  const { statSync } = await import('node:fs')
  try {
    return statSync(path).size
  } catch {
    return null
  }
}
