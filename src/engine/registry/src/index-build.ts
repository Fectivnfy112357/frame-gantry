import { readFileSync, writeFileSync, existsSync, mkdirSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { sha256Hex } from '@framegantry/schema'
import type { ComponentManifest, RegistryIndex, RegistryIndexEntry } from '@framegantry/schema'
import { listComponents } from './loader.ts'

export const REGISTRY_INDEX_VERSION = '1.0.0'
export const REGISTRY_INDEX_PATH = 'src/components/registry/index.json'

/** 键序无关的规范 JSON：digest 不能因为字段顺序变化而漂移。 */
export function canonicalJson(value: unknown): string {
  return JSON.stringify(sortDeep(value), null, 2)
}

function sortDeep(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(sortDeep)
  if (value !== null && typeof value === 'object') {
    const src = value as Record<string, unknown>
    const out: Record<string, unknown> = {}
    for (const k of Object.keys(src).sort()) out[k] = sortDeep(src[k])
    return out
  }
  return value
}

export function manifestDigest(m: unknown): string {
  return sha256Hex(canonicalJson(m))
}

export function indexEntryFor(m: ComponentManifest): RegistryIndexEntry {
  return {
    id: m.id,
    version: m.version,
    granularity: m.granularity,
    modality: m.modality,
    manifestDigest: manifestDigest(m),
    tokenSummary: [...m.themeTokens.consumes],
    assetBytes: m.assets.reduce((n, a) => n + a.bytes, 0),
    // §10.1：license 可选后，缺省分支必须存在——否则「校验放行了、索引生成崩了」。
    // 缺省只表达「未登记来源」，不再参与任何准入裁决。
    licenseSummary: m.license
      ? {
          redistributable: m.license.redistributable,
          kinds: [m.license.license],
          sources: [m.license.source]
        }
      : { redistributable: true, kinds: [], sources: [] }
  }
}

export function buildRegistryIndex(root: string, generatedAt: string): RegistryIndex {
  const entries: RegistryIndexEntry[] = []
  for (const c of listComponents(root)) {
    const m = JSON.parse(readFileSync(join(c.dir, 'manifest.json'), 'utf8')) as ComponentManifest
    entries.push(indexEntryFor(m))
  }
  entries.sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : a.version < b.version ? -1 : 1))
  return { indexVersion: REGISTRY_INDEX_VERSION, generatedAt, entries }
}

/**
 * 写索引并对齐确定性：条目没变就沿用旧的 generatedAt，保证连续两次生成字节相同（P3-2）。
 * generatedAt 只表示「这份条目集合是哪次生成的」，条目未变时它没有信息量。
 */
export function writeRegistryIndex(root: string, outPath: string, generatedAt: string): RegistryIndex {
  const abs = join(root, outPath)
  const next = buildRegistryIndex(root, generatedAt)
  const prev = readRegistryIndex(root)
  const unchanged =
    prev !== null &&
    prev.indexVersion === next.indexVersion &&
    JSON.stringify(prev.entries) === JSON.stringify(next.entries)
  const finalIndex: RegistryIndex = unchanged ? { ...next, generatedAt: prev.generatedAt } : next
  const text = JSON.stringify(finalIndex, null, 2) + '\n'
  if (!unchanged || !existsSync(abs)) {
    mkdirSync(dirname(abs), { recursive: true })
    writeFileSync(abs, text)
  }
  return finalIndex
}

export interface IndexSyncViolation {
  ruleId: string
  field: string
  message: string
}

const key = (id: string, version: string) => id + '@' + version

/** G25⑤：索引项 == manifest 摘要（逐条比对，不看条目总数）。 */
export function checkIndexSync(root: string, index: RegistryIndex): IndexSyncViolation[] {
  const out: IndexSyncViolation[] = []
  const disk = new Map<string, RegistryIndexEntry>()
  for (const c of listComponents(root)) {
    const m = JSON.parse(readFileSync(join(c.dir, 'manifest.json'), 'utf8')) as ComponentManifest
    const e = indexEntryFor(m)
    disk.set(key(e.id, e.version), e)
  }
  const inIndex = new Map(index.entries.map((e) => [key(e.id, e.version), e]))
  for (const [k, e] of disk) {
    const found = inIndex.get(k)
    if (!found) {
      out.push({
        ruleId: 'G25/PUB-INDEX-STALE',
        field: k,
        message: 'component on disk but missing from src/components/registry/index.json'
      })
      continue
    }
    if (found.manifestDigest !== e.manifestDigest) {
      out.push({
        ruleId: 'G25/PUB-INDEX-DIGEST',
        field: k,
        message: 'manifestDigest ' + found.manifestDigest.slice(0, 8) + ' != ' + e.manifestDigest.slice(0, 8)
      })
    }
    if (found.tokenSummary.join(',') !== e.tokenSummary.join(',')) {
      out.push({
        ruleId: 'G25/PUB-INDEX-SUMMARY',
        field: k,
        message: 'tokenSummary [' + found.tokenSummary.join(',') + '] != [' + e.tokenSummary.join(',') + ']'
      })
    }
  }
  for (const [k] of inIndex) {
    if (!disk.has(k))
      out.push({ ruleId: 'G25/PUB-INDEX-STALE', field: k, message: 'index entry has no component on disk' })
  }
  return out
}

export function readRegistryIndex(root: string): RegistryIndex | null {
  const p = join(root, REGISTRY_INDEX_PATH)
  if (!existsSync(p)) return null
  return JSON.parse(readFileSync(p, 'utf8')) as RegistryIndex
}
