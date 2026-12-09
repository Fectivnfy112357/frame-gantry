import { chmodSync, copyFileSync, existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { join, relative } from 'node:path'
import { digestOf, readPlanStrict, sha256Hex } from '@framegantry/schema'
import { InternalError } from '@framegantry/schema/internal/errors'
import type {
  DeliveryPackage,
  DeliveryPackageFile,
  Entry,
  EvidenceIndex,
  LicenseManifest,
  RenderFingerprint,
  RenderPlan,
  RunManifest
} from '@framegantry/schema'

const JSON_INDENT = 2

/**
 * 写 JSON 并（可选）收紧权限。
 *
 * 幂等性要点：render-plan.json 是 0444 只读副本，同一个 outDir 再跑一次时
 * writeFileSync 会 EACCES —— 交付包必须可重复生成，所以已存在的目标先放开写权限。
 */
function writeJson(path: string, value: unknown, mode?: number): string {
  if (existsSync(path)) chmodSync(path, 0o644)
  writeFileSync(path, JSON.stringify(value, null, JSON_INDENT) + '\n')
  if (mode !== undefined) chmodSync(path, mode)
  return path
}

function fileDigest(path: string): string {
  return sha256Hex(readFileSync(path))
}

/**
 * §4.3 G26 退役（2026-12-08 裁决：资产不需要许可信息）之后，交付包里的许可清单只做一件事：
 * 把 src/components/registry/index.json 已有的 licenseSummary 按本次 plan 的组件汇总，并如实标出缺项。
 * 不新增资产元数据字段，也不参与交付裁决。
 */
export function buildLicenseManifest(p: {
  root: string
  plan: Pick<RenderPlan, 'components'>
  registryIndexPath?: string
}): LicenseManifest {
  const indexPath = join(p.root, p.registryIndexPath ?? 'src/components/registry/index.json')
  const manifest: LicenseManifest = {
    generatedAt: new Date().toISOString(),
    source: 'src/components/registry/index.json',
    entries: [],
    missing: [],
    complete: true
  }
  if (!existsSync(indexPath)) {
    manifest.complete = false
    manifest.missing = p.plan.components.map((c) => c.id + '@' + c.version)
    return manifest
  }
  const index = JSON.parse(readFileSync(indexPath, 'utf8')) as {
    entries?: Array<{
      id: string
      version: string
      licenseSummary?: { redistributable?: boolean; kinds?: string[]; sources?: string[] }
    }>
  }
  const byKey = new Map((index.entries ?? []).map((e) => [e.id + '@' + e.version, e]))
  const seen = new Set<string>()
  for (const c of p.plan.components) {
    const key = c.id + '@' + c.version
    if (seen.has(key)) continue
    seen.add(key)
    const entry = byKey.get(key)
    if (!entry) {
      manifest.missing.push(key)
      manifest.complete = false
      continue
    }
    manifest.entries.push({
      id: c.id,
      version: c.version,
      redistributable: entry.licenseSummary?.redistributable !== false,
      kinds: [...(entry.licenseSummary?.kinds ?? [])],
      sources: [...(entry.licenseSummary?.sources ?? [])]
    })
  }
  manifest.entries.sort((a, b) => (a.id + '@' + a.version < b.id + '@' + b.version ? -1 : 1))
  return manifest
}

function verifyArtifacts(
  outDir: string,
  manifest: RunManifest
): { resolved: boolean; unresolved: string[]; verified: string[] } {
  const unresolved: string[] = []
  const verified: string[] = []
  for (const artifact of manifest.artifacts ?? []) {
    const path = join(outDir, artifact.path)
    if (!existsSync(path)) {
      unresolved.push(artifact.path)
      continue
    }
    // 只有 digest 的口径可复算时才核对（plan / fingerprint 的 digest = digestOf(JSON)）
    if (artifact.kind === 'plan' || artifact.kind === 'fingerprint') {
      try {
        const actual = digestOf(JSON.parse(readFileSync(path, 'utf8')))
        if (actual !== artifact.digest) unresolved.push(artifact.path + ' (digest mismatch)')
        else verified.push(artifact.path)
      } catch {
        unresolved.push(artifact.path + ' (unparsable)')
      }
    }
  }
  return { resolved: unresolved.length === 0, unresolved, verified }
}

/**
 * §3.3 S10 交付包：视频（或帧清单）+ 报告 + fingerprint + 许可清单 + plan 只读副本 + 证据索引。
 *
 * 「自洽」指两件可机械核对的事：run-manifest 的 artifacts[] 全部可解析；包内每个文件的
 * digest 与 package.json 的记录一致。任何一件不成立都抛 InternalError —— 交付包不许半真。
 */
export function buildDeliveryPackage(p: {
  outDir: string
  root: string
  entry: Entry
  status: 'qualified' | 'unverified'
  plan: RenderPlan
  fingerprint: RenderFingerprint
  manifestPath: string
  evidenceIndex: EvidenceIndex
  runId: string
  reportPath?: string
  mediaPath?: string
  framesDir?: string
  frameHashes?: string[]
  planPath?: string
}): DeliveryPackage {
  const dir = join(p.outDir, 'deliver')
  mkdirSync(join(dir, 'evidence'), { recursive: true })
  const files: DeliveryPackageFile[] = []
  const add = (role: DeliveryPackageFile['role'], absPath: string) =>
    files.push({ role, path: relative(dir, absPath), digest: fileDigest(absPath) })

  // plan 只读副本：经 readPlanStrict（旧 planVersion 直接在交付前被拒绝，不做尽力解析）
  const planPath = p.planPath ?? join(p.outDir, 'plan.json')
  const strict = readPlanStrict(readFileSync(planPath, 'utf8'))
  const planCopy = writeJson(join(dir, 'render-plan.json'), strict.plan, 0o444)
  add('plan', planCopy)

  add('fingerprint', copyIfExists(dir, join(p.outDir, 'fingerprint.json'), 'fingerprint.json'))
  add('manifest', copyIfExists(dir, p.manifestPath, 'run-manifest.json'))
  if (p.reportPath && existsSync(p.reportPath)) {
    add('report', copyIfExists(dir, p.reportPath, 'validation-report.json'))
  }

  const mediaInfo: Record<string, unknown> = { kind: p.mediaPath && existsSync(p.mediaPath) ? 'media' : 'png-sequence' }
  if (p.mediaPath && existsSync(p.mediaPath)) {
    const mediaCopy = join(dir, 'media', 'out' + (p.mediaPath.slice(p.mediaPath.lastIndexOf('.')) || ''))
    mkdirSync(join(dir, 'media'), { recursive: true })
    copyFileSync(p.mediaPath, mediaCopy)
    add('media', mediaCopy)
    mediaInfo.file = relative(dir, mediaCopy)
  }
  if (p.framesDir && existsSync(p.framesDir)) {
    mediaInfo.dir = relative(dir, p.framesDir)
    mediaInfo.frames = p.frameHashes?.length ?? 0
  }
  const mediaJson = writeJson(join(dir, 'media.json'), mediaInfo)
  add('media', mediaJson)

  if (p.framesDir && p.frameHashes && p.frameHashes.length > 0) {
    const framesIndex = writeJson(join(dir, 'frames-index.json'), {
      generatedAt: new Date().toISOString(),
      dir: relative(dir, p.framesDir),
      count: p.frameHashes.length,
      frames: p.frameHashes.map((sha256, i) => ({
        frame: i,
        file: 'frame_' + String(i).padStart(6, '0') + '.png',
        sha256
      }))
    })
    add('frames-index', framesIndex)
  }

  const license = buildLicenseManifest({ root: p.root, plan: p.plan })
  add('license', writeJson(join(dir, 'license-manifest.json'), license))

  add('evidence', writeJson(join(dir, 'evidence', 'index.json'), p.evidenceIndex))

  // 自洽核对 ①：run-manifest 的 artifacts[] 全部可解析
  const manifest = JSON.parse(readFileSync(join(dir, 'run-manifest.json'), 'utf8')) as RunManifest
  const artifacts = verifyArtifacts(p.outDir, manifest)
  // 自洽核对 ②：包内每个文件的 digest 与记录一致
  const digestsMatch = files.every((f) => existsSync(join(dir, f.path)) && fileDigest(join(dir, f.path)) === f.digest)
  const planReadOnly = (statSync(planCopy).mode & 0o222) === 0
  const evidenceIndexWritten = existsSync(join(dir, 'evidence', 'index.json'))

  const pkg: DeliveryPackage = {
    packageDir: dir,
    generatedAt: new Date().toISOString(),
    entry: p.entry,
    status: p.status,
    deliverable: p.status === 'qualified',
    files,
    checks: {
      artifactsResolved: artifacts.resolved,
      digestsMatch,
      planReadOnly,
      evidenceIndexWritten,
      digestsVerified: artifacts.verified,
      unresolvedArtifacts: artifacts.unresolved
    }
  }
  writeJson(join(dir, 'package.json'), pkg)
  if (!artifacts.resolved || !digestsMatch || !planReadOnly) {
    throw new InternalError(
      'E_DELIVER_INCONSISTENT',
      'delivery package is not self-consistent: artifacts=' +
        JSON.stringify(artifacts.unresolved) +
        ' digestsMatch=' +
        digestsMatch +
        ' planReadOnly=' +
        planReadOnly
    )
  }
  return pkg
}

function copyIfExists(dir: string, from: string, name: string): string {
  const to = join(dir, name)
  copyFileSync(from, to)
  return to
}
