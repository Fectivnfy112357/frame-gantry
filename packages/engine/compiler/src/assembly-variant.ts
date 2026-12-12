/**
 * 合成期可见性见证的对照图（QP4-01 的 A01 缺口）。
 *
 * 这里不做判定：判定在 `@framegantry/postprocess` 的整帧逐像素比对里，读的是「有这条实例」
 * 与「没有这条实例参与本窗口」两张同帧画面的差。本模块只负责造**单点差异**的对照图，
 * 并自己断言除目标节点时间窗之外没有任何字段变化——否则「差」就不只归因于这条实例。
 *
 * 为什么把时间窗推到渲染窗口之外，而不是缩 rect／改不透明度：时间窗之外宿主给元素
 * `visibility:hidden`（`host-template.ts` 的 active 判定），实例确实不参与合成，且
 * 不会因为最小尺寸、描边或裁剪留下残余像素；判定仍然只由整帧像素差给出。
 */
import { assemblyDigest } from '@framegantry/schema'
import type { AssemblyDoc, AssemblyNode } from '@framegantry/schema'

export interface VisibilityVariant {
  doc: AssemblyDoc
  /** 目标节点的声明路径（与 operations[].visible 同一写法）。 */
  instancePath: string
  /** 原时间窗：用来核对「这条实例本来确实在本窗口内」。 */
  originalWindow: { startFrame: number; durationFrames: number }
  baseDigest: string
  variantDigest: string
}

function findNodes(nodes: readonly AssemblyNode[], path: string, out: AssemblyNode[]): void {
  for (const node of nodes) {
    if (node.path === path) out.push(node)
    if (node.children) findNodes(node.children, path, out)
  }
}

function windowOf(node: AssemblyNode, doc: AssemblyDoc): { startFrame: number; durationFrames: number } {
  return {
    startFrame: node.startFrame ?? 0,
    durationFrames: node.durationFrames ?? doc.composition.durationFrames
  }
}

/**
 * 造对照图。目标实例原本就不落在渲染窗口内时直接拒绝：
 * 用一条本来就不可见的实例做见证，得到的「差为 0」什么也证明不了。
 */
export function visibilityWitnessVariant(doc: AssemblyDoc, instancePath: string): VisibilityVariant {
  const matches: AssemblyNode[] = []
  findNodes(doc.components, instancePath, matches)
  if (matches.length === 0) throw new Error('E_VIS_VARIANT_UNKNOWN: no node declares path ' + instancePath)
  if (matches.length > 1) {
    throw new Error('E_VIS_VARIANT_AMBIGUOUS: ' + matches.length + ' nodes declare path ' + instancePath)
  }
  const original = windowOf(matches[0]!, doc)
  const duration = doc.composition.durationFrames
  const intersects = original.startFrame < duration && original.startFrame + original.durationFrames > 0
  if (!intersects) {
    throw new Error(
      'E_VIS_VARIANT_NOOP: ' +
        instancePath +
        ' is already outside the render window [' +
        original.startFrame +
        ', ' +
        (original.startFrame + original.durationFrames) +
        ') vs 0..' +
        (duration - 1)
    )
  }
  const variant = structuredClone(doc) as AssemblyDoc
  const copies: AssemblyNode[] = []
  findNodes(variant.components, instancePath, copies)
  const target = copies[0]!
  target.startFrame = duration
  target.durationFrames = 1
  assertSingleDelta(doc, variant, instancePath)
  return {
    doc: variant,
    instancePath,
    originalWindow: original,
    baseDigest: assemblyDigest(doc),
    variantDigest: assemblyDigest(variant)
  }
}

/**
 * 单点差异断言：把目标节点的时间窗在对账视图里抹平后，两张图必须逐字相同。
 * 差异不止目标节点时抛 `E_VIS_VARIANT_DRIFT`——见证的「差」必须只能归因于这条实例。
 */
export function assertSingleDelta(base: AssemblyDoc, variant: AssemblyDoc, instancePath: string): void {
  const normalize = (doc: AssemblyDoc): string => {
    const copy = structuredClone(doc) as AssemblyDoc
    const nodes: AssemblyNode[] = []
    findNodes(copy.components, instancePath, nodes)
    for (const node of nodes) {
      delete (node as { startFrame?: number }).startFrame
      delete (node as { durationFrames?: number }).durationFrames
    }
    return JSON.stringify(copy)
  }
  if (normalize(base) !== normalize(variant)) {
    throw new Error('E_VIS_VARIANT_DRIFT: witness variant changed more than the target node window')
  }
}
