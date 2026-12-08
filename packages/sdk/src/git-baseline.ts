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
export function resolveLatestBaselineTag(root: string, sdkVersion: string = SDK_VERSION): string {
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
    if (numeric.length > 0) return (numeric[0] as { tag: string }).tag
  } catch {
    /* 非 git 仓库或无法执行 git：回落到文档形式 */
  }
  return expectedBaselineTag(sdkVersion)
}
function git(root: string, args: string[]): string {
  return execFileSync('git', args, { cwd: root, encoding: 'utf8', timeout: 20000 }).trim()
}

/**
 * 取法：`git diff --name-only <tag>`（tag → 工作树，含已暂存与未暂存）∪
 * `git ls-files --others --exclude-standard`（未跟踪的新文件，忽略 .gitignore 命中的）。
 * 不含被 .gitignore 排除的路径（out/、node_modules/、.worktrees/…）。
 */
export function computeGitBaseline(root: string, tag: string = resolveLatestBaselineTag(root)): GitBaseline {
  try {
    git(root, ['rev-parse', '--verify', '--quiet', 'refs/tags/' + tag])
  } catch {
    return { available: false, tag, diffFiles: [], reason: 'tag ' + tag + ' not found (no version baseline yet)' }
  }
  try {
    const changed = git(root, ['diff', '--name-only', tag]).split('\n').filter(Boolean)
    const untracked = git(root, ['ls-files', '--others', '--exclude-standard']).split('\n').filter(Boolean)
    return { available: true, tag, diffFiles: [...new Set([...changed, ...untracked])].sort() }
  } catch (err) {
    return {
      available: false,
      tag,
      diffFiles: [],
      reason: String((err as Error).message).split('\n')[0] ?? 'git diff failed'
    }
  }
}
