import { mapPosition, normalizeSourcePath } from '@framegantry/compiler'
import type { SourceMapLike } from '@framegantry/compiler'
import type { RawCallSample } from '@framegantry/runtime'
import type { RawCallRecord } from '@framegantry/schema'

/**
 * 把运行期样本（bundle 行列）映回源码位置（§2.5 的 {instancePath,file,line,count}）。
 * 映射不到时 file='unmapped'、line=0 —— G29 会把它判 needs-evidence，不得当成「无调用」。
 */
export function resolveRawCalls(
  samples: RawCallSample[],
  sourceMaps: Record<string, string>,
  repoRoot: string
): RawCallRecord[] {
  const byKey = new Map<string, RawCallRecord>()
  for (const s of samples) {
    let file = 'unmapped'
    let line = 0
    const mapText = s.bundle ? (sourceMaps[s.bundle] ?? sourceMaps['./' + s.bundle]) : undefined
    if (mapText && s.line > 0) {
      try {
        const pos = mapPosition(JSON.parse(mapText) as SourceMapLike, s.line, s.column)
        if (pos) {
          file = normalizeSourcePath(pos.source, repoRoot)
          line = pos.line
        }
      } catch {
        /* 映射失败按 unmapped 处理 */
      }
    }
    // G29 按 instancePath 审计；同一源码位置被两个实例调用时不能合并成一个实例记录。
    const key = s.instancePath + '|' + file + ':' + String(line)
    const prev = byKey.get(key)
    if (prev) prev.count += s.count
    else byKey.set(key, { instancePath: s.instancePath, file, line, count: s.count })
  }
  return [...byKey.values()]
}
