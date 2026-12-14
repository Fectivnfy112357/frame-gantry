import type { Thresholds } from './project.ts'

/** 融叠与运动衰减使用相同的归一化帧差下界。 */
export const DISSOLVE_BAND_THRESHOLD = 0.02

/**
 *全量阈值表的〔建议默认〕值。**这是全仓唯一的默认值产源**：
 * gates/thresholds-policy 与 sdk/normalize 都从这里取，不得各写一份。
 * 放 schema 而非 gates 是因为 sdk → gates 是禁向（no-layer-imports-gates）。
 * 凡本表之外的数值常量不得出现在 gates/** 与 validator/**（UT-SCHEMA-12）。
 * 〔待裁决 〕：色差（非 solid 区）与 LUFS/TP 没有正式值 → 表内给 null，判据保持 needs-threshold。
 */
export const DEFAULT_THRESHOLDS: Thresholds = {
  maxStillFramesDefault: 0,
  blackLumaThreshold: 8,
  blackFrameAllowed: 1,
  cutToleranceFrames: 0,
  colorMaxDelta: 6, // 0–255 整数（v0.1 误写 6/255）
  colorSpace: 'srgb',
  colorMetric: 'maxChannelDelta',
  maxOutOfPalette: 0.02,
  lufs: null, // needs-threshold：交付规格不是质量门限
  truePeakDbtp: null,
  lufsTolerance: 1.0,
  audioSilenceMinSec: 0.5,
  cutThreshold: 0.15,
  dissolveMaxFrames: 24,
  readinessTimeoutMs: 15000,
  stallGapMs: 45000,
  totalTimeoutMs: null,
  pixelBudget: 4800 * 3840 * 2160,
  diskSafetyFactor: 0.9
}

/** totalTimeoutMs 的默认公式：frames/fps*1000*3 + 60000 */
export function defaultTotalTimeoutMs(durationFrames: number, fps: number): number {
  return (durationFrames / fps) * 1000 * 3 + 60000
}
