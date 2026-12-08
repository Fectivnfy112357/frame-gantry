import { execFileSync } from 'node:child_process'
import { SDK_VERSION } from '@render-sdk/schema'
// G25⑥/G27① 的过滤谓词收敛在 schema（单一产源），这里只做再导出以保持既有导入路径可用。
export { touchesPackages, touchesLockfile } from '@render-sdk/schema'

/**
 * 版本基线（§4.3 G25⑥ / G27① 的 diff 基准）。
 * 文档规定形式是 baseline/<major>.<minor>，因此 SDK 0.1.x 对应 baseline/0.1；
 * 仓库里同时存在用户口径的 baseline/v0 别名，指向同一提交。
 */
export const BASELINE_TAG_PREFIX = 'baseline/'

export function expectedBaselineTag(sdkVersion: string = SDK_VERSION): string {
  const parts = sdkVersion.split('.')
  return BASELINE_TAG_PREFIX + (parts[0] ?? '0') + '.' + (parts[1] ?? '0')
}

export interface GitBaseline {
  available: boolean
  tag: string | null
  /** 相对基线的变更文件（已跟踪的改动 + 未跟踪的新文件，已排除 .gitignore） */
  diffFiles: string[]
  reason?: string
}

/**
 * 取「最新可用的 baseline 标签」（用户 2026-12-08 09:12 裁决：版本升到 0.1.1 并新增 baseline/0.1.1）。
 * 只看数字形式的 baseline/<major>[.<minor>[.<patch>]]，按数值取最大；
 * `baseline/v0` 这类别名不参与比较（它不是文档形式，也不能表示新版本）。
 * 一个都没有时回落到文档形式 baseline/<major>.<minor>，让报错文案仍然可读。
 */
/** 数字形式的 baseline 标签，按版本从大到小（baseline/v0 这类别名不参与）。 */
export function listNumericBaselineTags(root: string): string[] {
  try {
    const tags = execFileSync('git', ['tag', '-l', BASELINE_TAG_PREFIX + '*'], {
      cwd: root,
      encoding: 'utf8',
      timeout: 20000
    })
      .trim()
      .split('\n')
      .filter(Boolean)
    const numeric: Array<{ tag: string; key: [number, number, number] }> = []
    for (const tag of tags) {
      const m = /^baseline\/(\d+)\.(\d+)(?:\.(\d+))?$/.exec(tag)
      if (!m) continue
      numeric.push({ tag, key: [Number(m[1]), Number(m[2]), Number(m[3] ?? 0)] })
    }
    numeric.sort((a, b) => b.key[0] - a.key[0] || b.key[1] - a.key[1] || b.key[2] - a.key[2])
    return numeric.map((n) => n.tag)
  } catch {
    return []
  }
}

export function resolveLatestBaselineTag(root: string, sdkVersion: string = SDK_VERSION): string {
  const tags = listNumericBaselineTags(root)
  if (tags.length > 0) return tags[0] as string
  return expectedBaselineTag(sdkVersion)
}

function commitOf(root: string, ref: string): string | null {
  try {
    return git(root, ['rev-parse', '--verify', '--quiet', ref + '^{commit}'])
  } catch {
    return null
  }
}

/**
 * 选 diff 基准（G25⑥ / G27① 共用）。
 *
 * 「最新数字基线标签」是常规基准；但若它**正好指向 HEAD**（里程碑提交打在 HEAD 上），
 * git diff --name-only <tag> 恒为空，两条判据都会在里程碑提交上空转——
 * 实测反例：baseline/0.1.7 指向 0.1.7 的里程碑提交时，G25⑥ 对「本轮改了 packages/**」
 * 报 PUB-OK，连带 E2E-02 的「合法样片不可交付」变成 exit 0。
 * 因此这里回退到**上一枚数字标签**：把「本轮相对上一个已验收状态的改动」重新判出来。
 * 线性历史是本仓的前提；若标签落在旁支，回退仍按数值序取第一枚不指向 HEAD 的标签。
 */
export function resolveDiffBaseTag(
  root: string,
  latest: string = resolveLatestBaselineTag(root)
): { tag: string; fallbackFrom: string | null } {
  const head = commitOf(root, 'HEAD')
  if (!head) return { tag: latest, fallbackFrom: null }
  if (commitOf(root, 'refs/tags/' + latest) !== head) return { tag: latest, fallbackFrom: null }
  const chain = [latest, ...listNumericBaselineTags(root).filter((t) => t !== latest)]
  let lastOnHead = latest
  for (const tag of chain) {
    const commit = commitOf(root, 'refs/tags/' + tag)
    if (!commit) continue
    if (commit !== head) return { tag, fallbackFrom: latest === tag ? null : latest }
    lastOnHead = tag
  }
  // 所有数字标签都指向 HEAD：保持**最新**那枚（没有更早的已验收状态可退；diff 恒 0 是仓库状态使然）
  void lastOnHead
  return { tag: latest, fallbackFrom: null }
}
function git(root: string, args: string[]): string {
  return execFileSync('git', args, { cwd: root, encoding: 'utf8', timeout: 20000 }).trim()
}

/**
 * 取法：`git diff --name-only <tag>`（tag → 工作树，含已暂存与未暂存）∪
 * `git ls-files --others --exclude-standard`（未跟踪的新文件，忽略 .gitignore 命中的）。
 * 不含被 .gitignore 排除的路径（out/、node_modules/、.worktrees/…）。
 */
export function computeGitBaseline(root: string, tag?: string): GitBaseline {
  const requested = tag ?? resolveLatestBaselineTag(root)
  // 里程碑提交（最新标签指向 HEAD）退回上一枚数字标签，见 resolveDiffBaseTag
  const { tag: base } = resolveDiffBaseTag(root, requested)
  const effectiveTag = base
  try {
    git(root, ['rev-parse', '--verify', '--quiet', 'refs/tags/' + effectiveTag])
  } catch {
    return {
      available: false,
      tag: effectiveTag,
      diffFiles: [],
      reason: 'tag ' + effectiveTag + ' not found (no version baseline yet)'
    }
  }
  try {
    const changed = git(root, ['diff', '--name-only', effectiveTag]).split('\n').filter(Boolean)
    const untracked = git(root, ['ls-files', '--others', '--exclude-standard']).split('\n').filter(Boolean)
    return { available: true, tag: effectiveTag, diffFiles: [...new Set([...changed, ...untracked])].sort() }
  } catch (err) {
    return {
      available: false,
      tag: effectiveTag,
      diffFiles: [],
      reason: String((err as Error).message).split('\n')[0] ?? 'git diff failed'
    }
  }
}
