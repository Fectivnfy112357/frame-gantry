import { frameAt } from './time.ts'

export interface MotionPhaseSpec {
  fps: number
  frames: number
  holdSeconds: number
}

/** 固定片头停留，运动跨剩余离散帧，末帧精确落在终态。 */
export function motionPhase({ fps, frames, holdSeconds }: MotionPhaseSpec, frame: number): number {
  const hold = frameAt(holdSeconds, fps)
  if (
    !Number.isSafeInteger(frames) ||
    frames <= hold + 1 ||
    !Number.isSafeInteger(frame) ||
    frame < 0 ||
    frame >= frames
  ) {
    throw new Error('E_RETIME_RANGE: hold and motion must fit the half-open frame range')
  }
  return Math.max(0, (frame - hold) / (frames - 1 - hold))
}
