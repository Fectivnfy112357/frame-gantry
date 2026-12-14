import { DISSOLVE_BAND_THRESHOLD } from '@framegantry/schema'
import type { RenderPlan } from '@framegantry/schema'
import type { FrameStats } from './scan.ts'

type Frames = readonly (Pick<FrameStats, 'frame' | 'meanLuma' | 'diffRms'> & { diffPrev?: number })[]
// 只在同一镜头连续运动时解释峰值。实例边界、孤立跳变、亮度反向或缺帧均保留原候选。
function settling(frames: Frames, i: number, threshold: number) {
  const prev = frames[i - 1]
  const peak = frames[i]!
  const next = frames[i + 1]
  const tail = frames[i + 2]
  if (
    !prev ||
    !next ||
    !tail ||
    prev.frame !== peak.frame - 1 ||
    next.frame !== peak.frame + 1 ||
    tail.frame !== peak.frame + 2
  )
    return false
  const a = peak.diffPrev ?? 0
  const b = next.diffPrev ?? 0
  const c = tail.diffPrev ?? 0
  const first = peak.meanLuma - prev.meanLuma
  const second = next.meanLuma - peak.meanLuma
  const third = tail.meanLuma - next.meanLuma
  return (
    a > b &&
    b > c &&
    c > DISSOLVE_BAND_THRESHOLD &&
    a - b < Math.min(b, threshold) &&
    Math.abs(first) / 255 < threshold &&
    first * second > 0 &&
    second * third > 0 &&
    Math.abs(first) > Math.abs(second) &&
    Math.abs(second) > Math.abs(third)
  )
}

// 静止间隔两侧各有一次跳变，短闪的出点不能压掉入点。
function isPeak(frames: Frames, i: number) {
  const peak = frames[i]!.diffPrev ?? 0
  for (const step of [-1, 1]) {
    for (let distance = 1; distance <= 3; distance++) {
      const d = frames[i + distance * step]?.diffPrev
      if (d === undefined || d === 0) break
      if (d > peak) return false
    }
  }
  return true
}

function cutPeaks(plan: RenderPlan, frames: Frames, threshold: number) {
  const shots = plan.components.filter((c) => c.granularity === 'shot')
  const starts = new Set(shots.map((s) => s.startFrame))
  const ends = new Set(shots.map((s) => s.endFrame))
  const boundaries = new Set(plan.components.flatMap((c) => [c.startFrame, c.endFrame]))
  const hard = new Set(plan.cuts.filter((c) => c.kind === 'hard').map((c) => c.frame))
  const observed: number[] = []
  const motion: number[] = []
  const localized: number[] = []
  for (const [i, s] of frames.entries()) {
    const f = s.frame
    if ((s.diffPrev ?? 0) < threshold) {
      // RMS 仅补验实际换镜处的硬切。声明本身、均匀小幅变亮或静止帧均不能证明发生切换。
      if (!hard.has(f) || !starts.has(f) || !ends.has(f) || (s.diffRms ?? 0) < threshold || !isPeak(frames, i)) continue
      localized.push(f)
    } else {
      if (!isPeak(frames, i)) continue
      if (
        settling(frames, i, threshold) &&
        ![f, f + 1, f + 2].some((t) => boundaries.has(t)) &&
        shots.some((c) => c.startFrame < f && c.endFrame > f + 2)
      ) {
        motion.push(f)
        continue
      }
    }
    observed.push(f)
  }
  return { observed, motion, localized }
}

// 按容差分配，每个观测只供一个硬切使用。先保留精确命中，避免较早的声明借走后一个切点。
function matchPeaks(declared: number[], observed: number[], tolerance: number) {
  const matches = new Map<number, number>()
  const available = new Set(observed)
  for (const [index, f] of declared.entries()) {
    if (available.delete(f)) matches.set(index, f)
  }
  // 精确命中后优先分配容差内的峰。按时间依次匹配最早可用值，
  // 避免把后一个切点唯一能用的峰分给前一个更远的错位声明。
  const ordered = declared.map((frame, index) => ({ frame, index })).sort((a, b) => a.frame - b.frame)
  for (const radius of [tolerance, Math.max(6, tolerance * 3)]) {
    const candidates = [...available].sort((a, b) => a - b)
    let cursor = 0
    for (const { frame, index } of ordered) {
      if (matches.has(index)) continue
      while (cursor < candidates.length && candidates[cursor]! < frame - radius) cursor++
      const peak = candidates[cursor]
      if (peak !== undefined && peak <= frame + radius) {
        matches.set(index, peak)
        available.delete(peak)
        cursor++
      }
    }
  }
  return matches
}

export function analyzeCuts(plan: RenderPlan, frames: Frames, threshold: number, tolerance: number) {
  const peaks = cutPeaks(plan, frames, threshold)
  const declaredHard = plan.cuts.filter((c) => c.kind === 'hard').map((c) => c.frame)
  const declaredDissolve = plan.cuts.filter((c) => c.kind === 'dissolve')
  const matches = matchPeaks(declaredHard, peaks.observed, tolerance)
  const claimed = new Set(matches.values())
  const transitions = declaredDissolve.map((d) => {
    const startHit = [...peaks.observed, ...peaks.motion].find((o) => Math.abs(o - d.frame) <= tolerance)
    const end = d.endFrame
    if (end !== undefined && startHit !== undefined) claimed.add(startHit)
    const hasBand =
      end !== undefined &&
      frames.some((x) => x.frame > d.frame && x.frame <= end && (x.diffPrev ?? 0) > DISSOLVE_BAND_THRESHOLD)
    return { d, startHit, hasBand }
  })
  const extra = peaks.observed.filter(
    (o) => !claimed.has(o) && !declaredDissolve.some((x) => x.endFrame !== undefined && o >= x.frame && o <= x.endFrame)
  )
  return { ...peaks, declaredHard, declaredDissolve, transitions, matches, extra }
}
