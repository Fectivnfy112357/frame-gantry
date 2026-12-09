import type { ComponentClosureEntry, ComponentManifestSet } from '@framegantry/schema'
import type { Instance } from '@framegantry/registry'
import { manifestKey } from '@framegantry/schema'

/** 闭包裁剪：只注入被引用组件；barrel（整包导入）在静态层禁止。 */
export function computeClosure(
  instances: Instance[],
  manifests: ComponentManifestSet,
  bundles: Map<string, { digest: string; file: string }>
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

/**
 * 整包导入（barrel）判定。
 * 作用域改名（旧作用域 @render-sdk → 新作用域 @framegantry）后只认新作用域，会让「拿旧作用域
 * 整包导入」的组件静默通过——那是判据变宽，不是改名。两个作用域都认。
 */
export function assertNoBarrel(imports: string[]): string[] {
  return imports.filter((i) => /^(@render-sdk\/|@framegantry\/|\/index$|\.\/index$)/.test(i))
}
