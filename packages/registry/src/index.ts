import { resolve } from 'node:path'
import { findComponentDir, loadManifest, loadManifestSet, listComponents } from './loader.ts'

export * from './seed.ts'
export * from './validate-manifest.ts'
export * from './instance-tree.ts'
export * from './loader.ts'
export * from './consumers.ts'
export * from './index-build.ts'

export interface Registry {
  root: string
  findComponentDir(id: string): string | null
  loadManifest: typeof loadManifest
  loadManifestSet: typeof loadManifestSet
  listComponents: typeof listComponents
}

export function openRegistry(root: string): Registry {
  const abs = resolve(root)
  return {
    root: abs,
    findComponentDir: (id) => findComponentDir(abs, id),
    loadManifest: loadManifest,
    loadManifestSet,
    listComponents
  }
}
