import { resolve } from 'node:path'
import { findComponentDir, loadManifest, loadManifestSet, listComponents } from './loader.ts'

export * from './seed.ts'
export * from './validate-manifest.ts'
export * from './instance-tree.ts'
export * from './loader.ts'
export * from './consumers.ts'
export * from './index-build.ts'
export * from './resolve.ts'
export { resolveWorldOwners } from './world-owners.ts'
export * from './assembly-resolve.ts'

export interface Registry {
  root: string
  /** 项目级自定义组件根（已校验的绝对路径；空数组 = 只解析库与夹具） */
  componentRoots: readonly string[]
  findComponentDir(id: string): string | null
  loadManifest: typeof loadManifest
  loadManifestSet: typeof loadManifestSet
  listComponents: typeof listComponents
}

/**
 * 打开一个 registry 视图。`componentRoots` 是受控入口的项目级组件目录：
 * 它参与「按 id 解析」，但**不参与** `listComponents`（索引/发布判据只认生产根），
 * 因此挂一个自定义目录不会改变 components/registry/index.json 的条目集合。
 */
export function openRegistry(root: string, componentRoots: readonly string[] = []): Registry {
  const abs = resolve(root)
  const extras = [...componentRoots]
  return {
    root: abs,
    componentRoots: extras,
    findComponentDir: (id) => findComponentDir(abs, id, extras),
    loadManifest: (r, id, extra) => loadManifest(r, id, extra ?? extras),
    loadManifestSet: (r, nodes, extra) => loadManifestSet(r, nodes, extra ?? extras),
    listComponents
  }
}
