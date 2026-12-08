import type { ComponentClosureEntry, ComponentManifestSet } from '@render-sdk/schema'
import type { Instance } from '@render-sdk/registry'
import { manifestKey } from '@render-sdk/schema'

/** 闭包裁剪：只注入被引用组件；barrel（整包导入）在静态层禁止。 */
export function computeClosure(
  instances: Instance[],
  manifests: ComponentManifestSet,
  bundles: Map<string, { digest: string; file: string }>,
): ComponentClosureEntry[] {
  const seen = new Set<string>()
  const out: ComponentClosureEntry[] = []
  for (const inst of instances) {
    const key = manifestKey(inst.id, inst.version)
    if (seen.has(key)) continue
    seen.add(key)
    const b = bundles.get(key)
    if (!b) continue
    if (!manifests.has(key)) continue
    out.push({ id: inst.id, version: inst.version, moduleDigest: b.digest, bundleFile: b.file })
  }
  return out.sort((a, b) => (a.id < b.id ? -1 : 1))
}

export function assertNoBarrel(imports: string[]): string[] {
  return imports.filter((i) => /^(@render-sdk\/|\/index$|\.\/index$)/.test(i))
}
