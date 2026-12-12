import { design } from './design.mjs'
import { portraits } from './drift.mjs'
// 两个旧稿共享同一组输入，面部尺寸、眼位、发束和水面仍由造型求解器管理。
export const subjects = { tianyi: { ...design, eyes: 'open' }, maid: portraits.drift }
export const poses = {
  calm: { expression: 'calm', yaw: 0, gaze: 0 },
  focus: { expression: 'focus', yaw: 24, gaze: -0.55, lift: -0.1, pupil: 0.92 },
  wink: { expression: 'wink', yaw: -18, gaze: 0.38, pupil: 1.05 },
  surprise: { expression: 'surprise', yaw: -26, gaze: 0.31, lift: 0.12, pupil: 0.92 },
  smile: { expression: 'smile', yaw: 15, gaze: 0.35, lift: -0.16 },
  closed: { expression: 'closed', yaw: -8, gaze: 0 }
}
export function eyeStudy(subject, framing, pose) {
  const base = subjects[subject]
  const [width, height] =
    framing === 'full'
      ? subject === 'tianyi'
        ? [684, 964]
        : [1568, 936]
      : framing === 'head'
        ? [480, 480]
        : framing === 'face'
          ? [560, 420]
          : [1152, 720]
  return { ...base, width, height, framing, look: { ...poses[pose], print: framing === 'eye' } }
}
