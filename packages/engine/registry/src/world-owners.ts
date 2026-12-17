import { canonicalPaths, type AssemblyDoc } from '@framegantry/schema'
import type { Instance } from './instance-tree.ts'

type Binding = Readonly<{ instancePath: string; ownerKey: string }>

/**
 * Only the assembly's explicit entity/appearance relation can bind a local
 * address to a declared owner. A node label or path never becomes a world key.
 */
export function resolveWorldOwners(
  doc: AssemblyDoc,
  instances: readonly Pick<Instance, 'instancePath'>[]
): readonly Binding[] {
  if (!doc.entities?.length) return []
  // canonicalPaths uses only the component tree; share the production resolver
  // map rather than reproducing its nested index/address convention.
  const paths = canonicalPaths(doc)
  const live = new Set(instances.map((i) => i.instancePath))
  const owners = new Map<string, string | null>()
  const keys = new Set<string>()
  for (const { name, instance, additionalInstances } of doc.entities) {
    if (keys.has(name)) throw new Error('E_WORLD_OWNER_DUPLICATE: ' + name)
    keys.add(name)
    for (const ref of [instance, ...(additionalInstances ?? [])]) {
      const path = paths.get(ref)
      if (path === undefined || !live.has(path)) throw new Error('E_WORLD_OWNER_UNBOUND: ' + ref)
      const previous = owners.get(path)
      // The existing assembly admits overlapping primary roles. It cannot
      // certify a unique world owner, so provide no continuity for that address.
      owners.set(path, previous === undefined || previous === name ? name : null)
    }
  }
  return [...owners].flatMap(([instancePath, ownerKey]) => (ownerKey?.trim() ? [{ instancePath, ownerKey }] : []))
}
