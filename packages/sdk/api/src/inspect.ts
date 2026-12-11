/**
 * SDK 的显式诊断入口（QP4-03）。
 *
 * 它**不在** run / compile / renderFrames / renderFilm 的任何路径上：
 * 只有调用方明确要体检时才跑。返回值是报告，不改成片、不改运行状态、不给门禁。
 */
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { STRUCTURE_RECORD_DIR, STRUCTURE_RECORD_FILE } from '@framegantry/schema/internal'
import { inspectFilm as inspectFilmCore } from '@framegantry/postprocess'
import type { BlackIntervalCredential, DiagnosticReport, PresetRange } from '@framegantry/postprocess'

export interface InspectFilmOptions {
  /** 最终成片（MP4）。帧序列目录不在 v1 的诊断口径里。 */
  mediaPath: string
  /** 某次运行的产物目录；给了就默认读它下面的内部结构记录。 */
  outDir?: string
  structureRecordPath?: string
  expectedBlack?: Array<{ startFrame: number; endFrame: number; reason: string }>
  credentials?: BlackIntervalCredential[]
  presets?: PresetRange[]
  step?: number
  maxFrames?: number
}

/**
 * 按需体检。默认口径：长边 320 px、area 缩放、真实 PTS；98–100% 只作软提示。
 * 结构记录是**可选**输入：没有记录也能出像素报告，只是结构那几栏标「未读」。
 */
export async function inspectFilm(o: InspectFilmOptions): Promise<DiagnosticReport> {
  const recordPath =
    o.structureRecordPath ?? (o.outDir ? join(o.outDir, STRUCTURE_RECORD_DIR, STRUCTURE_RECORD_FILE) : undefined)
  return inspectFilmCore({
    mediaPath: o.mediaPath,
    ...(recordPath && existsSync(recordPath) ? { structureRecordPath: recordPath } : {}),
    ...(o.expectedBlack ? { expectedBlack: o.expectedBlack } : {}),
    ...(o.credentials ? { credentials: o.credentials } : {}),
    ...(o.presets ? { presets: o.presets } : {}),
    ...(o.step !== undefined ? { step: o.step } : {}),
    ...(o.maxFrames !== undefined ? { maxFrames: o.maxFrames } : {})
  })
}

export type { BlackIntervalCredential, DiagnosticReport, PresetRange }
