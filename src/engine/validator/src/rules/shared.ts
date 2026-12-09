import type { RuleResult, ObjectRef, RenderPlan, ComponentManifestSet } from '@framegantry/schema'
import { manifestKey } from '@framegantry/schema'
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

export function stillLimitFor(frame: number, plan: RenderPlan, manifests: ComponentManifestSet): number {
  const range = plan.frameAttribution.ranges.find((r) => frame >= r.start && frame < r.end)
  const active = range?.active ?? []
  const declared: number[] = []
  for (const a of active) {
    const m = manifests.get(manifestKey(a.id, a.version))
    const v = m?.acceptance.maxStillFrames
    if (typeof v === 'number') declared.push(v)
  }
  if (active.length > 0 && declared.length === active.length) return Math.min(...declared)
  const projectDefault = 0
  return Math.max(projectDefault, declared.length ? Math.min(...declared) : projectDefault)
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
