import { DEFAULT_THRESHOLDS, defaultTotalTimeoutMs } from '@framegantry/schema'
import type { Thresholds, ExpectKind } from '@framegantry/schema'

export type ThresholdName = keyof Thresholds

export interface ThresholdDecision {
  name: ThresholdName | 'colorMaxDelta:non-solid'
  value: number | string | null
  status: 'ok' | 'needs-threshold'
}

const NON_SOLID_NOTE = '色差（ramp/palette/effect 与非 solid 区）没有正式值（D3 未裁）'
const LUFS_NOTE = 'LUFS/TP 是交付规格而非质量门限，D3 未裁 → 恒 needs-threshold'

/** §2.6：needs-threshold 的唯一产生点。本项目阈值优先，否则用〔建议默认〕。 */
export function effectiveOrDefault(name: ThresholdName, project?: Partial<Thresholds>): ThresholdDecision {
  if (name === 'lufs' || name === 'truePeakDbtp') {
    const v = project?.[name]
    if (v === null || v === undefined) return { name, value: null, status: 'needs-threshold' }
    return { name, value: v, status: 'ok' }
  }
  const v = project?.[name]
  if (v !== undefined && v !== null) return { name, value: v as number, status: 'ok' }
  const d = DEFAULT_THRESHOLDS[name]
  if (d === null) return { name, value: null, status: 'needs-threshold' }
  return { name, value: d as number, status: 'ok' }
}

/**
 * 色差：solid 有保守默认；effect / notJudged 不使用色差（§10.2 判区域里有没有内容、
 * 或由作者给出不判理由）→ 直接放行，不给数值；ramp / palette 仍 needs-threshold。
 */
export function colorDecision(kind: ExpectKind['kind'], project?: Partial<Thresholds>): ThresholdDecision {
  if (kind === 'solid') {
    const v = project?.colorMaxDelta
    if (v === null) return { name: 'colorMaxDelta:non-solid', value: null, status: 'needs-threshold' }
    return { name: 'colorMaxDelta', value: v ?? (DEFAULT_THRESHOLDS.colorMaxDelta as number), status: 'ok' }
  }
  if (kind === 'effect' || kind === 'notJudged') return { name: 'colorMaxDelta:non-solid', value: null, status: 'ok' }
  return { name: 'colorMaxDelta:non-solid', value: null, status: 'needs-threshold' }
}

export function totalTimeoutFor(project: Partial<Thresholds> | undefined, durationFrames: number, fps: number): number {
  const v = project?.totalTimeoutMs
  if (typeof v === 'number') return v
  return defaultTotalTimeoutMs(durationFrames, fps)
}

/** §4.3 G19③ 的「连续 d > 0.02」实现期常量（与 maxOutOfPalette 同值但语义不同，单独命名避免混淆）。 */
export const DISSOLVE_BAND_THRESHOLD = 0.02

export const THRESHOLD_NOTES = { NON_SOLID_NOTE, LUFS_NOTE }
