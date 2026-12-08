import { execFileSync } from 'node:child_process'
import { SDK_VERSION } from '@render-sdk/schema'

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

function git(root: string, args: string[]): string {
  return execFileSync('git', args, { cwd: root, encoding: 'utf8', timeout: 20000 }).trim()
}

/**
 * 取法：`git diff --name-only <tag>`（tag → 工作树，含已暂存与未暂存）∪
 * `git ls-files --others --exclude-standard`（未跟踪的新文件，忽略 .gitignore 命中的）。
 * 不含被 .gitignore 排除的路径（out/、node_modules/、.worktrees/…）。
 */
export function computeGitBaseline(root: string, tag: string = expectedBaselineTag()): GitBaseline {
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
    return { available: false, tag, diffFiles: [], reason: String((err as Error).message).split('\n')[0] ?? 'git diff failed' }
  }
}

/** G25⑥：为适配新题材改框架源码的次数 = 触及 packages/** 的 diff 文件数。 */
export function touchesPackages(files: string[]): string[] {
  return files.filter((f) => f.startsWith('packages/'))
}

/** G27①：lockfile 是否在本次变更里。 */
export function touchesLockfile(files: string[]): boolean {
  return files.some((f) => /(^|\/)package-lock\.json$/.test(f))
}
