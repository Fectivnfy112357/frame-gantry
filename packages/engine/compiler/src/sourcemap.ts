import { COMPONENT_ROOT, TEST_COMPONENT_ROOT } from '@framegantry/registry'

/**
 * 组件源码在 sourcemap 里的路径锚点，按长度降序。两个根来自 loader 的常量（不另抄一份）：
 * 生产根 components，测试根 tests/fixtures/components。
 *
 * 顺序**不是**无所谓：测试根 `tests/fixtures/components/` 包含生产根 `components/` 这一段，
 * 短锚点先匹配会把夹具源码错归成 `components/<group>/<id>/src/...`（丢掉 `tests/fixtures/`）。
 * 长前缀优先才等价于「命中的是真正的那个根」。
 */
const COMPONENT_PATH_ANCHORS: readonly string[] = [COMPONENT_ROOT + '/', TEST_COMPONENT_ROOT + '/'].sort(
  (a, b) => b.length - a.length
)

/**
 * 最小 VLQ 源映射（Source Map v3 的 mappings 字段）。
 * 只做「生成位置 → 原始位置」单向查询，不处理 names / sourcesContent。
 */
const B64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/'

export interface SourceMapLike {
  sources: string[]
  mappings: string
}
export interface SourcePosition {
  source: string
  line: number
  column: number
}

export function decodeVlq(segment: string): number[] {
  const out: number[] = []
  let shift = 0
  let value = 0
  for (const ch of segment) {
    const d = B64.indexOf(ch)
    if (d < 0) continue
    const cont = (d & 32) !== 0
    value += (d & 31) << shift
    if (cont) {
      shift += 5
      continue
    }
    const neg = (value & 1) !== 0
    const v = value >> 1
    out.push(neg ? -v : v)
    shift = 0
    value = 0
  }
  return out
}

/** genLine 从 1 开始，genCol 从 0 开始（V8 栈帧的列号）。 */
export function mapPosition(map: SourceMapLike, genLine: number, genCol: number): SourcePosition | null {
  const lines = map.mappings.split(';')
  if (genLine < 1 || genLine > lines.length) return null
  let src = 0
  let srcLine = 0
  let srcCol = 0
  let best: SourcePosition | null = null
  for (let i = 0; i < genLine; i++) {
    const segments = (lines[i] ?? '').split(',')
    let genColAcc = 0
    for (const seg of segments) {
      if (!seg) continue
      const f = decodeVlq(seg)
      genColAcc += f[0] ?? 0
      if (f.length >= 4) {
        src += f[1] ?? 0
        srcLine += f[2] ?? 0
        srcCol += f[3] ?? 0
      }
      if (i === genLine - 1 && f.length >= 4 && genColAcc <= genCol) {
        best = { source: map.sources[src] ?? '', line: srcLine + 1, column: srcCol }
      }
    }
  }
  return best
}

/** 从 bundle 文本里取 inline sourcemap（esbuild sourcemap:'inline' 的产物）。 */
export function extractInlineSourceMap(bundleText: string): SourceMapLike | null {
  const at = bundleText.lastIndexOf('sourceMappingURL=data:application/json')
  if (at < 0) return null
  const lineEnd = bundleText.indexOf('\n', at)
  const line = bundleText.slice(at, lineEnd < 0 ? undefined : lineEnd)
  const comma = line.indexOf('base64,')
  if (comma < 0) return null
  const b64 = line.slice(comma + 7).trim()
  try {
    const json = Buffer.from(b64, 'base64').toString('utf8')
    const parsed = JSON.parse(json) as SourceMapLike
    if (!Array.isArray(parsed.sources) || typeof parsed.mappings !== 'string') return null
    return parsed
  } catch {
    return null
  }
}

/** 把 map.sources 的条目归一成仓库相对路径（esbuild 会写成相对 cwd 的路径或绝对路径）。 */
export function normalizeSourcePath(source: string, repoRoot: string): string {
  const p = source.replace(/\\/g, '/')
  // 先按组件根切：命中生产根或测试根都得到「磁盘上真实存在」的仓库相对路径。
  // 长前缀优先（见 COMPONENT_PATH_ANCHORS），并且必须在最后的 components/ 兜底之前。
  for (const anchor of COMPONENT_PATH_ANCHORS) {
    const at = p.indexOf(anchor)
    if (at >= 0) return p.slice(at)
  }
  const root = repoRoot.replace(/\\/g, '/').replace(/\/$/, '') + '/'
  if (p.startsWith(root)) return p.slice(root.length)
  // 渲染工作目录里的产物路径（out/components/<id>@<ver>.js）只写 components/…，没有根前缀。
  const atComponents = p.indexOf('components/')
  if (atComponents >= 0) return p.slice(atComponents)
  return p.replace(/^\.\//, '')
}
