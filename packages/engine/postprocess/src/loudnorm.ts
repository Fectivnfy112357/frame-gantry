import { OUTPUT_SAMPLE_RATE } from '@framegantry/schema'
import { runTool, mustRun, ToolError } from './ffmpeg.ts'

export interface AudioTarget {
  lufs: number | null
  truePeakDbtp: number | null
}

export interface LoudnormMeasurement {
  inputI: number
  inputTp: number
  inputLra: number
  inputThresh: number
}

/**
 * AAC 编码会把真峰值再抬约 +1.7 dB（实测）。要让**最终 MP4** 满足 ≤ target.truePeakDbtp（交付口径 -1.0），
 * 编码前必须先把峰值压到 target - 2.0 dB（即 -3.0 dBTP），留出编码余量与浮点误差。
 */
export const AAC_ENCODE_HEADROOM_DB = 2.0

/** alimiter 的 level 默认 true（会把输出自动抬到接近 0 dBTP），必须显式关掉；这里集中成常量供单测核对。 */
// 回补前瞻窗口并在 EOF 排空缓冲，防止音频整体晚于画面约 5 ms。
export const ALIMITER_ARGS = ':level=false:latency=true'

/** 第一遍：只测。必须解析 loudnorm 的 JSON，而不是用 input/output 估计值当结果。 */
export async function measurePass(input: string, target: AudioTarget): Promise<LoudnormMeasurement> {
  const args = [
    '-hide_banner',
    '-nostats',
    '-i',
    input,
    '-af',
    'loudnorm=I=' + String(target.lufs ?? -16) + ':TP=' + String(target.truePeakDbtp ?? -1) + ':print_format=json',
    '-f',
    'null',
    '-'
  ]
  const r = await runTool('ffmpeg', args)
  const json = r.stderr.slice(r.stderr.lastIndexOf('{'))
  const m = json.match(/"input_i"\s*:\s*"(-?[0-9.]+)"/)
  const tp = json.match(/"input_tp"\s*:\s*"(-?[0-9.]+)"/)
  const lra = json.match(/"input_lra"\s*:\s*"(-?[0-9.]+)"/)
  const th = json.match(/"input_thresh"\s*:\s*"(-?[0-9.]+)"/)
  if (!m || !tp || !lra || !th) throw new ToolError('ffmpeg loudnorm (measure pass)', r.code, r.stderr)
  return { inputI: Number(m[1]), inputTp: Number(tp[1]), inputLra: Number(lra[1]), inputThresh: Number(th[1]) }
}

/**
 * 两遍 loudnorm + alimiter：
 *   pass1 测 → pass2 用 measured_* 应用，再串 alimiter 限幅（limit 由 truePeakDbtp 换算成线性）。
 * target 两者皆 null 时不处理（由调用方只做 mux，并让 音频质量 报 needs-threshold）。
 */
export async function normalizeAudio(input: string, output: string, target: AudioTarget): Promise<void> {
  if (target.lufs === null && target.truePeakDbtp === null) throw new Error('E_NO_AUDIO_TARGET: loudnorm 需要显式目标')
  const m = await measurePass(input, target)
  // 编码前目标：最终目标 - AAC 抬升余量。loudnorm 的 TP 与 alimiter 的 limit 用同一个值，
  // 避免 loudnorm 冲到 -1 之后被 limiter 再压到 -3（那会把 LUFS 一起拉低、产生二次失真）。
  const preEncodeTp = (target.truePeakDbtp ?? -1) - AAC_ENCODE_HEADROOM_DB
  const limit = Math.pow(10, preEncodeTp / 20)
  // 两个 filter 必须用逗号链接；冒号只在同一个 filter 的选项之间
  const loudnorm = [
    'loudnorm=I=' + String(target.lufs ?? -16) + ':TP=' + String(preEncodeTp) + ':LRA=11',
    'measured_I=' +
      m.inputI +
      ':measured_TP=' +
      m.inputTp +
      ':measured_LRA=' +
      m.inputLra +
      ':measured_thresh=' +
      m.inputThresh,
    'linear=true'
  ].join(':')
  const filter = loudnorm + ',alimiter=limit=' + limit.toFixed(4) + ALIMITER_ARGS
  await mustRun('ffmpeg', [
    '-hide_banner',
    '-nostats',
    '-y',
    '-i',
    input,
    '-af',
    filter,
    '-ar',
    String(OUTPUT_SAMPLE_RATE),
    output
  ])
}
