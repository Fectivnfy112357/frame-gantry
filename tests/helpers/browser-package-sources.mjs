import { lstat } from 'node:fs/promises'
import { relative, sep } from 'node:path'
import { resolveToolchainExport, toolchainPackageScope } from '../../packages/engine/compiler/src/toolchain-package.ts'

/** Check runtime import edges left by esbuild, not source-text mentions or an inferred package graph. */
export async function verifyBrowserPackageSources(stage, metafile) {
  const displayPath = (path) => relative(stage, path).split(sep).join('/')
  const failures = new Set()
  for (const [importer, input] of Object.entries(metafile.inputs)) {
    for (const edge of input.imports) {
      // A source checkout can resolve a bare runtime import through a
      // tsconfig alias. Its installed build still uses the package export.
      const specifier = edge.external ? edge.path : edge.original
      if (!specifier?.startsWith(toolchainPackageScope)) continue
      const result = resolveToolchainExport(stage, specifier)
      if (result?.error) {
        const target = result.target ? displayPath(result.target) : '<unresolved>'
        failures.add(`${importer} imports ${specifier} -> ${target} (${result.error})`)
      } else if (result?.path) {
        const target = await lstat(result.path).catch((error) => {
          if (error.code !== 'ENOENT' && error.code !== 'ENOTDIR') throw error
          return undefined
        })
        if (!target?.isFile())
          failures.add(`${importer} imports ${specifier} -> ${displayPath(result.path)} (not a staged file)`)
      }
    }
  }
  if (failures.size) throw new Error('E_SDK_BROWSER_SOURCE:\n' + [...failures].sort().join('\n'))
}
