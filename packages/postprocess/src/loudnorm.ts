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

/** 第一遍：只测。必须解析 loudnorm 的 JSON，而不是用 input/output 估计值当结果（§3.8）。 */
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
 * 两遍 loudnorm + alimiter（§3.8）：
 *   pass1 测 → pass2 用 measured_* 应用，再串 alimiter 限幅（limit 由 truePeakDbtp 换算成线性）。
 * target 两者皆 null 时不处理（由调用方只做 mux，并让 G21 报 needs-threshold）。
 */
export async function normalizeAudio(input: string, output: string, target: AudioTarget): Promise<void> {
  if (target.lufs === null && target.truePeakDbtp === null) throw new Error('E_NO_AUDIO_TARGET: loudnorm 需要显式目标')
  const m = await measurePass(input, target)
  const limit = Math.pow(10, (target.truePeakDbtp ?? -1) / 20)
  // 两个 filter 必须用逗号链接；冒号只在同一个 filter 的选项之间
  const loudnorm = [
    'loudnorm=I=' + String(target.lufs ?? -16) + ':TP=' + String(target.truePeakDbtp ?? -1) + ':LRA=11',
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
  const filter = loudnorm + ',alimiter=limit=' + limit.toFixed(4) + ':level=false'
  await mustRun('ffmpeg', ['-hide_banner', '-nostats', '-y', '-i', input, '-af', filter, '-ar', '48000', output])
}
