/**
 * 确定性基础 · 时间换算（原语）。
 *
 * 帧号 → 秒、秒 → 帧号是全片唯一的两处换算：组件各写一份除法就会出现
 * 「同一个 cue 在两条轨道上差一帧」。fps 必须为正，否则静默产出 Infinity。
 */
import { EaseError } from './ease.ts'

/** 帧号 → 秒：全片唯一的时间换算，避免每个组件各写一份除法（fps=0 会静默产出 Infinity）。 */
export function timeOf(frame: number, fps: number): number {
  if (!Number.isInteger(frame) || frame < 0) throw new EaseError('E_TIME_FRAME', 'frame must be a non-negative integer')
  if (!Number.isFinite(fps) || fps <= 0) throw new EaseError('E_TIME_FPS', 'fps must be a positive number')
  return frame / fps
}

export function frameAt(seconds: number, fps: number): number {
  if (!Number.isFinite(seconds) || seconds < 0) {
    throw new EaseError('E_TIME_SECONDS', 'seconds must be a non-negative number')
  }
  if (!Number.isFinite(fps) || fps <= 0) throw new EaseError('E_TIME_FPS', 'fps must be a positive number')
  return Math.round(seconds * fps)
}
