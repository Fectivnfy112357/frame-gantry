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

/**
 * 项目时钟（B-C1）：实例内物理采样只读这一份时间。
 *
 * fps 的唯一来源是计划；localFrame 允许小数（子帧），镜头进度是派生量而不是第六项输入。
 */
export interface DomainClock {
  /** 项目帧率，> 0；唯一来源是 plan.fps */
  fps: number
  /** 全片时间（秒） */
  projectSeconds: number
  /** 实例首帧 */
  instanceStartFrame: number
  /** 局部浮点帧（含子帧） */
  localFrame: number
  /** 实例有效帧数，不含结束帧 */
  validFrames: number
}

export function createDomainClock(input: DomainClock): DomainClock {
  const { fps, projectSeconds, instanceStartFrame, localFrame, validFrames } = input
  if (!Number.isFinite(fps) || fps <= 0) throw new EaseError('E_TIME_FPS', 'fps must be a positive number')
  if (!Number.isFinite(projectSeconds) || projectSeconds < 0) {
    throw new EaseError('E_TIME_SECONDS', 'projectSeconds must be a non-negative number')
  }
  if (!Number.isInteger(instanceStartFrame) || instanceStartFrame < 0) {
    throw new EaseError('E_TIME_FRAME', 'instanceStartFrame must be a non-negative integer')
  }
  if (!Number.isFinite(localFrame)) {
    throw new EaseError('E_TIME_FRAME', 'localFrame must be a finite number (subframes allowed)')
  }
  if (!Number.isInteger(validFrames) || validFrames < 1) {
    throw new EaseError('E_TIME_FRAME', 'validFrames must be a positive integer')
  }
  return { fps, projectSeconds, instanceStartFrame, localFrame, validFrames }
}

/** 局部秒 = 局部帧 ÷ fps。子帧按同一换算，不四舍五入。 */
export function localSecondsOf(clock: DomainClock): number {
  if (!clock || typeof clock !== 'object') throw new EaseError('E_TIME_FRAME', 'clock is required')
  if (!Number.isFinite(clock.fps) || clock.fps <= 0) throw new EaseError('E_TIME_FPS', 'fps must be a positive number')
  if (!Number.isFinite(clock.localFrame)) {
    throw new EaseError('E_TIME_FRAME', 'localFrame must be a finite number (subframes allowed)')
  }
  return clock.localFrame / clock.fps
}

/** 镜头进度 = 局部帧 ÷ max(1, 有效帧数 − 1)，限定在 0 到 1。 */
export function progressOf(clock: Pick<DomainClock, 'localFrame' | 'validFrames'>): number {
  if (!clock || typeof clock !== 'object') throw new EaseError('E_TIME_FRAME', 'clock is required')
  if (!Number.isFinite(clock.localFrame)) {
    throw new EaseError('E_TIME_FRAME', 'localFrame must be a finite number (subframes allowed)')
  }
  if (!Number.isInteger(clock.validFrames) || clock.validFrames < 1) {
    throw new EaseError('E_TIME_FRAME', 'validFrames must be a positive integer')
  }
  if (clock.validFrames === 1) return 0
  const span = clock.validFrames - 1
  return Math.min(1, Math.max(0, clock.localFrame / span))
}
