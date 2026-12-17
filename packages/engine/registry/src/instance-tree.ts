import type { TimelineNode, ComponentManifestSet, FrameAttribution, RoundingLogEntry } from '@framegantry/schema'
import { deriveInstanceSeed } from './seed.ts'

export interface Instance {
  instancePath: string
  id: string
  version: string
  startFrame: number
  endFrame: number
  parent: string | null
  depth: number
  slots: Record<string, unknown>
  rect?: TimelineNode['rect']
  resultRefs?: TimelineNode['resultRefs']
  children: string[]
}

export interface TreeResult {
  instances: Instance[]
  roundingLog: RoundingLogEntry[]
}

/** 秒 → 整数帧（Math.round），每次舍入都记 roundingLog（架构 4.1）。 */
function toFrames(
  value: number | undefined,
  frames: number | undefined,
  fps: number,
  field: string,
  log: RoundingLogEntry[]
): number | undefined {
  if (frames !== undefined) return frames
  if (value === undefined) return undefined
  const exact = value * fps
  const rounded = Math.round(exact)
  log.push({ field, seconds: value, frame: rounded, residualFrames: exact - rounded })
  return rounded
}

export function buildInstanceTree(
  nodes: TimelineNode[],
  manifests: ComponentManifestSet,
  opts: { fps: number; durationFrames: number; projectSeed: number }
): TreeResult {
  const instances: Instance[] = []
  // This indexes only the current assembly addresses. Neither the authored
  // node ID nor an array-index path proves cross-version world identity.
  const byPath = new Map<string, Instance>()
  const roundingLog: RoundingLogEntry[] = []

  const walk = (
    list: TimelineNode[],
    parentPath: string | null,
    depth: number,
    inheritStart: number,
    inheritEnd: number
  ) => {
    list.forEach((node, index) => {
      const path = parentPath === null ? node.id : parentPath + '/children[' + index + ']'
      if (byPath.has(path)) throw new Error('E_INSTANCE_ADDRESS_DUPLICATE: ' + path)
      const start = toFrames(node.startSeconds, node.startFrame, opts.fps, path + '.start', roundingLog) ?? inheritStart
      const dur = toFrames(node.durationSeconds, node.durationFrames, opts.fps, path + '.duration', roundingLog)
      const end = dur !== undefined ? start + dur : node.children?.length ? inheritEnd : inheritEnd
      const inst: Instance = {
        instancePath: path,
        id: node.component.id,
        version: node.component.version,
        startFrame: start,
        endFrame: end,
        parent: parentPath,
        depth,
        slots: node.slots ?? {},
        ...(node.rect === undefined ? {} : { rect: node.rect }),
        ...(node.resultRefs === undefined ? {} : { resultRefs: node.resultRefs }),
        children: []
      }
      instances.push(inst)
      byPath.set(path, inst)
      if (parentPath !== null) byPath.get(parentPath)!.children.push(path)
      if (node.children?.length) walk(node.children, path, depth + 1, start, end)
    })
  }
  walk(nodes, null, 1, 0, opts.durationFrames)
  void manifests
  return { instances, roundingLog }
}

/** 区间表 + 二分查找的紧凑形式；判据（首项 start=0、末项 end=duration、相邻相接、active 非空）。 */
export function computeAttribution(instances: Instance[], durationFrames: number): FrameAttribution {
  const points = new Set<number>([0, durationFrames])
  for (const i of instances) {
    if (i.startFrame >= 0 && i.startFrame <= durationFrames) points.add(i.startFrame)
    if (i.endFrame >= 0 && i.endFrame <= durationFrames) points.add(i.endFrame)
  }
  const sorted = [...points].sort((a, b) => a - b)
  const ranges: FrameAttribution['ranges'] = []
  for (let k = 0; k < sorted.length - 1; k++) {
    const start = sorted[k] as number
    const end = sorted[k + 1] as number
    if (end <= start) continue
    const active = instances
      .filter((i) => i.startFrame <= start && i.endFrame >= end)
      .map((i) => ({ id: i.id, version: i.version, depth: i.depth }))
    ranges.push({ start, end, active })
  }
  return { kind: 'ranges', ranges }
}

export function assertDepth(instances: Instance[], max = 4): string[] {
  return instances.filter((i) => i.depth > max).map((i) => 'depth ' + i.depth + ' > ' + max + ' at ' + i.instancePath)
}

export function relativeFrameOf(absoluteFrame: number, startFrame: number): number {
  return absoluteFrame - startFrame
}

export function seedFor(projectSeed: number, path: string): number {
  return deriveInstanceSeed(projectSeed, path)
}
