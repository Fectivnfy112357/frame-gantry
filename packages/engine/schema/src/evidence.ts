import type { GateVerdict } from './verdict.ts'
import type { Entry } from './invoke.ts'

/**
 * §3.11 L9 证据层：RunManifest / evidence 索引 / 交付包清单的类型与纯函数。
 *
 * 这一层只回答「哪个门禁读了哪个文件」，不判断对错（架构 L9「不做什么」）。
 * 快照文件系统的那部分在 packages/sdk/api/src/evidence.ts（schema 包要保持可在浏览器侧被引用）。
 */

export type RunManifestStageId = 'S0' | 'S1' | 'S2' | 'S3' | 'S4' | 'S5' | 'S6' | 'S7' | 'S8' | 'S9' | 'S10'

export interface RunManifestStage {
  stage: RunManifestStageId
  startedAt: string
  durationMs: number
}

export type RunManifestArtifactKind = 'plan' | 'build' | 'frames' | 'media' | 'report' | 'fingerprint' | 'license'

export interface RunManifestArtifact {
  kind: RunManifestArtifactKind
  path: string
  digest: string
}

export interface RunManifestEvidenceRef {
  gate: string
  ruleId: string
  ref: string
}

export interface RunManifest {
  runId: string
  startedAt: string
  finishedAt: string
  entry: Entry
  stages: RunManifestStage[]
  verdicts: GateVerdict[]
  artifacts: RunManifestArtifact[]
  evidence: RunManifestEvidenceRef[]
  forcedGates: Array<{ gateId: string; reason: string; operator: string }>
  envNotes: {
    ciMachineIdSource?: 'ci-image' | 'local-hostname'
    faultInjectionFlags?: string[]
  }
}

/** 证据引用的四类形态：能回放的（file/pointer）与不能回放但可读的（spec/command）。 */
export type EvidenceRefKind = 'file' | 'pointer' | 'spec' | 'command'

export interface EvidenceRefParts {
  kind: EvidenceRefKind
  path?: string
  pointer?: string
}

/**
 * evidence 字符串的分类（纯函数）。
 * 口径：只有 file / pointer 是「声称读了一个文件」，其余是规格引用（gates-spec:4.1）
 * 或命令（git diff --name-only main），后者不参与「引用可回放」的判定。
 */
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
  /** spec / command 没有文件可解析，记 true 但 resolvable=false */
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

/** §4.3 G26 退役后的许可清单形态：只从 registry 索引的既有 licenseSummary 汇总，不新增资产元数据。 */
export interface LicenseManifestEntry {
  id: string
  version: string
  redistributable: boolean
  kinds: string[]
  sources: string[]
}

export interface LicenseManifest {
  generatedAt: string
  source: 'src/components/registry/index.json'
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
  /** 只有 status==='qualified' 的包才算可交付；unverified 包仍生成，但显式标不可交付 */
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
