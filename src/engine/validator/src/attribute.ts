import type { ObjectRef, FrameAttribution, RenderPlan } from '@framegantry/schema'

/** 归因到最内层（depth 最大）；找不到活跃组件时返回 project-level 并说明编排空隙。 */
export function attribute(frame: number, attribution: FrameAttribution, plan: RenderPlan): ObjectRef {
  for (const range of attribution.ranges) {
    if (frame >= range.start && frame < range.end) {
      const deepest = [...range.active].sort((a, b) => b.depth - a.depth)[0]
      if (deepest)
        return {
          kind: 'component',
          id: deepest.id + '@' + deepest.version,
          frameRange: { start: frame, end: frame + 1 }
        }
      break
    }
  }
  void plan
  return { kind: 'project', id: plan.compositionId, frameRange: { start: frame, end: frame + 1 } }
}
