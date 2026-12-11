import type { Entry } from '@framegantry/schema'

/** Evidence 引用的四类形态：可回放的 file/pointer 与只供说明的 spec/command。 */
export type EvidenceRefKind = 'file' | 'pointer' | 'spec' | 'command'

export interface EvidenceRefParts {
  kind: EvidenceRefKind
  path?: string
  pointer?: string
}

/** 只有 file / pointer 声称引用了可回放的文件。 */
export function classifyEvidenceRef(ref: string): EvidenceRefParts {
  const raw = String(ref ?? '').trim()
  if (!raw) return { kind: 'spec' }
  if (/^git\s/.test(raw)) return { kind: 'command' }
  const specLike = /^[a-z][a-z0-9-]*:/i.test(raw) && !/^[A-Za-z]:[\\/]/.test(raw)
  if (specLike && !raw.startsWith('./') && !raw.startsWith('../')) return { kind: 'spec' }
  const [pathPart, ...rest] = raw.split('#/')
  const pointer = rest.length ? '#/' + rest.join('#/') : undefined
  const path = (pathPart ?? '').trim()
  if (!path) return pointer ? { kind: 'pointer', pointer } : { kind: 'spec' }
  if (/[<>{}]/.test(path)) return { kind: 'spec' }
  return pointer ? { kind: 'pointer', path, pointer } : { kind: 'file', path }
}

export interface EvidenceIndexEntry extends EvidenceRefParts {
  gate: string
  ruleId: string
  ref: string
  resolved: boolean
  resolvable: boolean
  resolvedPath?: string
}

export interface EvidenceIndex {
  runId: string
  entry: Entry
  generatedAt: string
  outDir: string
  root: string
  items: EvidenceIndexEntry[]
  unresolved: Array<{ gate: string; ruleId: string; ref: string }>
}

export interface LicenseManifestEntry {
  id: string
  version: string
  redistributable: boolean
  kinds: string[]
  sources: string[]
}

export interface LicenseManifest {
  generatedAt: string
  source: 'components/registry/index.json'
  entries: LicenseManifestEntry[]
  missing: string[]
  complete: boolean
}

export type DeliveryFileRole =
  'media' | 'report' | 'fingerprint' | 'manifest' | 'license' | 'plan' | 'evidence' | 'frames-index'

export interface DeliveryPackageFile {
  role: DeliveryFileRole
  path: string
  digest: string
}

export interface DeliveryPackage {
  packageDir: string
  generatedAt: string
  entry: Entry
  status: 'qualified' | 'unverified'
  /** qualified 才可交付；unverified 包仍生成并显式标记不可交付。 */
  deliverable: boolean
  files: DeliveryPackageFile[]
  checks: {
    artifactsResolved: boolean
    digestsMatch: boolean
    planReadOnly: boolean
    evidenceIndexWritten: boolean
    digestsVerified: string[]
    unresolvedArtifacts: string[]
  }
}
