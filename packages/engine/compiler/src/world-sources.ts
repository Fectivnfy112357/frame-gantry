import { readFileSync } from 'node:fs'
import { digestOf } from '@framegantry/schema'
import {
  assemblyDigest,
  canonicalPaths,
  manifestKey,
  sha256Hex,
  parseAssembly,
  type AssemblyDoc,
  type AssemblyNode,
  type BuildArtifact,
  type ComponentManifestSet,
  type RenderPlan
} from '@framegantry/schema'
import { hasIssuedRevisionChecks, type RevisionChecks } from '@framegantry/schema/internal'
import { inputViolation } from '@framegantry/registry'
import { freezeWorld } from './world-timeline.ts'
import type { CompiledWorld } from './world-definition.ts'

function describe(doc: AssemblyDoc, plan: RenderPlan, world: CompiledWorld, manifests: ComponentManifestSet) {
  const paths = canonicalPaths(doc)
  const nodes = new Map<string, { node: AssemblyNode; assemblyPointer: string }>()
  function visit(rows: AssemblyNode[], base: string) {
    rows.forEach((node, i) => {
      const assemblyPointer = base + '/' + i
      nodes.set(paths.get(node.path)!, { node, assemblyPointer })
      if (node.children) visit(node.children, assemblyPointer + '/children')
    })
  }
  visit(doc.components, '/components')
  const instances = plan.components.map(({ instancePath, id, version, moduleDigest, startFrame, endFrame, rect }) => {
    const { node, assemblyPointer } = nodes.get(instancePath)!
    const manifest = manifests.get(manifestKey(id, version))!
    const slots = node.slots ?? {}
    const inputs = manifest.inputs.filter((i) => Object.hasOwn(slots, i.name))
    return {
      instancePath,
      componentId: id,
      moduleDigest,
      startFrame,
      endFrame,
      assemblyPointer,
      slots,
      inputs,
      ...(rect ? { rect } : {}),
      ...(manifest.layout ? { layout: manifest.layout } : {}),
      produces: world.sources.filter((s) => s.producer.instancePath === instancePath).map((s) => s.object),
      reads: world.sources.filter((s) => s.readers.some((r) => r.instancePath === instancePath)).map((s) => s.object),
      assets: plan.assets.filter((a) => a.componentId === id).map((a) => a.logicalPath)
    }
  })
  return freezeWorld(structuredClone({ assemblyDigest: assemblyDigest(doc), worldId: world.id, instances }))
}

const sources = new WeakMap<BuildArtifact, { record: ReturnType<typeof describe>; doc: AssemblyDoc }>()
export function registerWorldSources(artifact: BuildArtifact, ...input: Parameters<typeof describe>) {
  sources.set(artifact, { record: describe(...input), doc: structuredClone(input[0]) })
}
export function readWorldSources(artifact: BuildArtifact) {
  return sources.get(artifact)?.record
}

type SlotEdit = {
  instancePath: string
  slot: string
  from: number
  to: number
  unit: 'px'
  allowed: readonly [number, number]
}
function slotNode(doc: AssemblyDoc, instancePath: string) {
  const paths = canonicalPaths(doc)
  const matches: AssemblyNode[] = []
  function visit(nodes: AssemblyNode[]) {
    for (const node of nodes) {
      if (paths.get(node.path) === instancePath) matches.push(node)
      if (node.children) visit(node.children)
    }
  }
  visit(doc.components)
  if (matches.length !== 1 || !matches[0]?.slots) throw Error('E_REVISION_AMBIGUOUS')
  return matches[0].slots
}

const revisions = new WeakSet<object>()
export type SlotRevision = ReturnType<typeof prepareSlotRevision>
/** 只产生候选文档。没有明确声明或缩放关系不明确时不猜测可修改来源。 */
export function prepareSlotRevision(artifact: BuildArtifact, edit: SlotEdit) {
  const origin = sources.get(artifact)
  const { instancePath, slot, from, to, unit, allowed } = edit
  const instance = origin?.record.instances.find((i) => i.instancePath === instancePath)
  const specs = instance?.inputs.filter((i) => i.name === slot)
  const spec = specs?.[0]
  if (
    !origin ||
    !instance ||
    !spec ||
    specs?.length !== 1 ||
    spec.type !== 'number' ||
    !instance.reads.length ||
    instance.layout ||
    unit !== 'px' ||
    !Array.isArray(allowed) ||
    allowed.length !== 2 ||
    !allowed.every(Number.isFinite) ||
    !Number.isFinite(from) ||
    !Number.isFinite(to) ||
    from === to ||
    instance.slots[slot] !== from ||
    to < allowed[0] ||
    to > allowed[1] ||
    inputViolation(spec, to)
  )
    throw Error('E_REVISION_SCOPE: ' + instancePath + '/' + slot)
  const candidate = structuredClone(origin.doc)
  const slots = slotNode(candidate, instancePath)
  slots[slot] = to
  const pointer = instance.assemblyPointer + '/slots/' + slot.replaceAll('~', '~0').replaceAll('/', '~1')
  const patch = { op: 'replace', path: pointer, value: to }
  const revision = freezeWorld({
    candidate,
    instancePath,
    slot,
    unit,
    from,
    to,
    beforeDigest: origin.record.assemblyDigest,
    afterDigest: assemblyDigest(candidate),
    patch,
    inverse: { ...patch, value: from },
    instance
  })
  revisions.add(revision)
  return revision
}

function checkedDoc(value: unknown, revision: SlotRevision, digest: string) {
  const parsed = parseAssembly(value)
  if (!revisions.has(revision) || !parsed.ok || assemblyDigest(parsed.doc) !== digest)
    throw Error('E_REVISION_CONFLICT')
  return parsed.doc
}
export function restoreSlotRevision(current: unknown, revision: SlotRevision) {
  const previous = structuredClone(checkedDoc(current, revision, revision.afterDigest))
  slotNode(previous, revision.instancePath)[revision.slot] = revision.from
  return checkedDoc(previous, revision, revision.beforeDigest)
}
export function acceptSlotRevision(current: unknown, revision: SlotRevision, checks: RevisionChecks) {
  checkedDoc(current, revision, revision.beforeDigest)
  if (
    !hasIssuedRevisionChecks(checks) ||
    checks.revisionDigest !== digestOf(revision) ||
    checks.beforeDigest !== revision.beforeDigest ||
    checks.afterDigest !== revision.afterDigest ||
    !checks.protectedFiles.length ||
    checks.protectedFiles.some((file) => sha256Hex(readFileSync(file.path)) !== file.sha256) ||
    !['revision-pixels', 'revision-source', 'revision-sound'].every((id) =>
      checks.verdicts.some((v) => v.ruleId === id)
    ) ||
    checks.verdicts.some((v) => v.status !== 'pass' || sha256Hex(readFileSync(v.evidence)) !== v.sha256)
  )
    throw Error('E_REVISION_PROTECTION')
  return structuredClone(revision.candidate)
}
