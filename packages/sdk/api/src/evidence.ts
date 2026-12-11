import { existsSync, readFileSync, statSync } from 'node:fs'
import { isAbsolute, join } from 'node:path'
import type { Entry, GateVerdict } from '@framegantry/schema'
import { classifyEvidenceRef } from './evidence-types.ts'
import type { EvidenceIndex, EvidenceIndexEntry } from './evidence-types.ts'

/**
 * 证据引用的解析口径（三条，按序）：
 *  1) 绝对路径 → 原样查；
 *  2) 相对 run 的 outDir（门禁产出的产物都在这里）；
 *  3) 相对仓库根（components/registry/、components/、docs 这类仓库内文件）。
 * 另有一条兼容规则：引用里的 `out/` 前缀在历史裁决里表示「本次 run 的产物目录」，
 * 因此 `out/plan.json` 等价于 `<outDir>/plan.json`——否则几十条既有 evidence 都要改写，
 * 而那些字符串本身是对的（它们一直指 run 的产物）。
 */
function resolveFile(path: string, roots: string[]): string | null {
  if (isAbsolute(path)) return existsSync(path) ? path : null
  const [outDir, repoRoot] = roots as [string, string]
  const candidates = [join(outDir, path), join(repoRoot, path)]
  if (path.startsWith('out/')) candidates.unshift(join(outDir, path.slice('out/'.length)))
  for (const p of candidates) {
    if (existsSync(p)) return p
  }
  return null
}

function pointerValue(doc: unknown, pointer: string): boolean {
  // 引用写法是 `file.json#/a/b`：去掉 '#' 后按 '/' 走（'#/a' → ['a']）
  const parts = pointer.replace(/^#/, '').split('/').filter(Boolean)
  let cursor: unknown = doc
  for (const raw of parts) {
    const key = raw.replace(/~1/g, '/').replace(/~0/g, '~')
    if (cursor === null || typeof cursor !== 'object') return false
    cursor = (cursor as Record<string, unknown>)[key]
    if (cursor === undefined) return false
  }
  return true
}

/**
 * §3.11：把每条裁决的 evidence 解析成索引项。
 * 「解析不到」不抛错——block 裁决指向缺失文件正是它要报的事实；索引如实记录 resolved=false，
 * 交付包只对本次 run 的产物（artifacts[]）做硬校验。
 */
export function buildEvidenceIndex(p: {
  runId: string
  entry: Entry
  verdicts: GateVerdict[]
  outDir: string
  root: string
}): EvidenceIndex {
  const roots = [p.outDir, p.root]
  const items: EvidenceIndexEntry[] = []
  for (const v of p.verdicts) {
    if (!v.evidence) continue
    const parts = classifyEvidenceRef(v.evidence)
    const resolvable = parts.kind === 'file' || parts.kind === 'pointer'
    let resolved = true
    let resolvedPath: string | undefined
    if (resolvable && parts.path) {
      const file = resolveFile(parts.path, roots)
      if (!file) resolved = false
      else {
        resolvedPath = file
        if (parts.kind === 'pointer' && parts.pointer) {
          resolved = false
          if (file.endsWith('.json')) {
            try {
              resolved = pointerValue(JSON.parse(readFileSync(file, 'utf8')), parts.pointer)
            } catch {
              resolved = false
            }
          }
        } else if (parts.kind === 'pointer') {
          resolved = true
        }
      }
    }
    items.push({
      gate: v.gateId,
      ruleId: v.ruleId,
      ref: v.evidence,
      kind: parts.kind,
      ...(parts.path ? { path: parts.path } : {}),
      ...(parts.pointer ? { pointer: parts.pointer } : {}),
      resolved,
      resolvable,
      ...(resolvedPath ? { resolvedPath } : {})
    })
  }
  return {
    runId: p.runId,
    entry: p.entry,
    generatedAt: new Date().toISOString(),
    outDir: p.outDir,
    root: p.root,
    items,
    unresolved: items
      .filter((i) => i.resolvable && !i.resolved)
      .map((i) => ({ gate: i.gate, ruleId: i.ruleId, ref: i.ref }))
  }
}

/** 读文件摘要时用：文件不存在返回 null，不抛。 */
export function fileSizeOf(path: string): number | null {
  return existsSync(path) ? statSync(path).size : null
}
