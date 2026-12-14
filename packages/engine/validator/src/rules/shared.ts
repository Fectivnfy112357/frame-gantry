import type { RuleResult, ObjectRef, RenderPlan, ComponentManifestSet } from '@framegantry/schema'
import type { FrameStats } from '../scan.ts'

export interface RuleInput {
  frames: FrameStats[]
  plan: RenderPlan
  manifests: ComponentManifestSet
}

export function rule(
  ruleId: string,
  status: RuleResult['status'],
  message: string,
  objectRef?: ObjectRef,
  measured?: number | string,
  limit?: number | string
): RuleResult {
  const r: RuleResult = { ruleId, status, message }
  if (objectRef) r.objectRef = objectRef
  if (measured !== undefined) r.measured = measured
  if (limit !== undefined) r.limit = limit
  return r
}

/** 归因到最内层活跃组件。 */
export function attributeFrame(frame: number, plan: RenderPlan): ObjectRef {
  const range = plan.frameAttribution.ranges.find((r) => frame >= r.start && frame < r.end)
  const deepest = range ? [...range.active].sort((a, b) => b.depth - a.depth)[0] : undefined
  if (deepest)
    return { kind: 'component', id: deepest.id + '@' + deepest.version, frameRange: { start: frame, end: frame + 1 } }
  return { kind: 'project', id: plan.compositionId, frameRange: { start: frame, end: frame + 1 } }
}

/** 相同像素跨实例边界时，进入新窗口的第一帧也消耗一次重复预算。 */
export function* stillWindows(
  frames: Pick<FrameStats, 'frame' | 'pixelSha256'>[],
  plan: RenderPlan,
  fallback: number,
  intervals: readonly { startFrame: number; endFrame: number; reason: string }[] = []
) {
  const boundaries = new Set(plan.components.flatMap((c) => [c.startFrame, c.endFrame]))
  let start = 0
  for (let i = 1; i <= frames.length; i++) {
    const prev = frames[i - 1]!
    const next = frames[i]
    const same = next && next.frame === prev.frame + 1 && next.pixelSha256 === prev.pixelSha256
    if (same) continue
    const first = frames[start]!.frame
    if (
      i - start > 1 &&
      !intervals.some(
        (r) =>
          typeof r.reason === 'string' &&
          r.reason.trim() &&
          Number.isInteger(r.startFrame) &&
          Number.isInteger(r.endFrame) &&
          r.startFrame <= first &&
          r.endFrame >= prev.frame
      )
    ) {
      let left = start
      for (let j = start + 1; j <= i; j++) {
        if (j !== i && !boundaries.has(frames[j]!.frame)) continue
        const frame = frames[left]!.frame
        const active = plan.components.filter((c) => c.startFrame <= frame && frame < c.endFrame)
        const declared = active.flatMap((c) =>
          typeof c.acceptance.maxStillFrames === 'number' ? [c.acceptance.maxStillFrames] : []
        )
        const limit =
          declared.length === 0
            ? fallback
            : declared.length === active.length
              ? Math.min(...declared)
              : Math.max(fallback, Math.min(...declared))
        const repeated = j - left - (left === start ? 1 : 0)
        if (repeated > 0) yield { frame, end: frames[j - 1]!.frame, line: left + 1, limit, repeated }
        left = j
      }
    }
    start = i
  }
}

export function runsOf<T>(
  items: T[],
  eq: (a: T, b: T) => boolean
): Array<{ start: number; end: number; length: number }> {
  const out: Array<{ start: number; end: number; length: number }> = []
  let start = 0
  for (let i = 1; i <= items.length; i++) {
    const same = i < items.length && eq(items[i] as T, items[start] as T)
    if (same) continue
    out.push({ start, end: i - 1, length: i - start })
    start = i
  }
  return out
}
