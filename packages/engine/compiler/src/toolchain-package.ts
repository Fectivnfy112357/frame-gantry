import { existsSync, readFileSync } from 'node:fs'
import { isAbsolute, relative, resolve, sep } from 'node:path'

export const toolchainPackageScope = '@framegantry/'

/** The installed vendor resolves a package only through its shipped manifest. */
export function resolveToolchainExport(toolchainRoot: string, specifier: string) {
  if (!specifier.startsWith(toolchainPackageScope)) return undefined
  const [packageName, ...parts] = specifier.slice(toolchainPackageScope.length).split('/')
  if (!packageName || packageName === '.' || packageName === '..' || /[\\:]/.test(packageName))
    return { error: 'invalid toolchain package name: ' + specifier }
  const subpath = parts.length ? './' + parts.join('/') : '.'
  const packageRoot = resolve(toolchainRoot, 'packages/engine', packageName)
  const manifestPath = resolve(packageRoot, 'package.json')
  if (!existsSync(manifestPath)) return { error: 'toolchain package missing: ' + specifier, target: manifestPath }
  let manifest: { exports?: Record<string, unknown> }
  try {
    manifest = JSON.parse(readFileSync(manifestPath, 'utf8'))
    if (!manifest || typeof manifest !== 'object') throw new Error('expected manifest object')
  } catch {
    return { error: 'toolchain package manifest unreadable or invalid: ' + specifier, target: manifestPath }
  }
  const exported = manifest.exports?.[subpath]
  if (typeof exported !== 'string')
    return { error: 'toolchain package export missing or unsupported: ' + specifier, target: manifestPath }
  const target = resolve(packageRoot, exported)
  const owned = relative(packageRoot, target)
  if (!exported.startsWith('./') || !owned || owned === '..' || owned.startsWith('..' + sep) || isAbsolute(owned))
    return { error: 'toolchain package export escapes its package: ' + specifier, target }
  return { path: target }
}
