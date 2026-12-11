import { execFileSync } from 'node:child_process'
// G25⑥/G27① 的过滤谓词收敛在 schema（单一产源），这里只做再导出以保持既有导入路径可用。
export { touchesPackages, touchesLockfile } from '@framegantry/schema'

/**
 * G25⑥ / G27① 的 diff 基准（§4.3）。
 *
 * 2026-12-08 用户裁决：当前是开发阶段而不是发布阶段，不再为每次提交创建版本基线标签，
 * 这套标签机制整体移除。基准改为**本地 main 分支的 HEAD**——main 只在验收合并时前进，
 * 语义上就是「上一个已验收状态」：不需要额外状态、不需要打标签，判据用
 * `git diff --name-only <main HEAD>` 就能直接复核。
 * 版本标签只在真正发布时才出现，且不参与任何门禁判据。
 */
export const DIFF_BASE_REF = 'main'

export interface GitBaseline {
  available: boolean
  /** 可复核的基准 ref；main 不可用时为 null（不得把不可用当成「0 个改动」） */
  ref: string | null
  /** 基准提交 sha，便于在报告里钉住「相对哪个状态」；不可用时为 null */
  commit: string | null
  /** 相对基线的变更文件（已跟踪的改动 + 未跟踪的新文件，已排除 .gitignore） */
  diffFiles: string[]
  reason?: string
}

function git(root: string, args: string[]): string {
  return execFileSync('git', args, {
    cwd: root,
    encoding: 'utf8',
    timeout: 20000,
    stdio: ['ignore', 'pipe', 'ignore']
  }).trim()
}

/** 解析基准 ref 的提交；非 git 仓库、没有 main、或 main 不可解析 → null（fail-closed）。 */
export function resolveDiffBaseCommit(root: string): string | null {
  try {
    return git(root, ['rev-parse', '--verify', '--quiet', DIFF_BASE_REF + '^{commit}'])
  } catch {
    return null
  }
}

/**
 * 取法：`git diff --name-only <main HEAD>`（基准 → 工作树：含分支上已提交的改动、已暂存与未暂存）∪
 * `git ls-files --others --exclude-standard`（未跟踪的新文件，忽略 .gitignore 命中的）。
 * 不含被 .gitignore 排除的路径（out/、node_modules/、.worktrees/…）。
 * main 不可用时不猜、不放行：available=false，由 G25⑥ / G27① 报 needs-evidence。
 */
export function computeGitBaseline(root: string): GitBaseline {
  const commit = resolveDiffBaseCommit(root)
  if (!commit) {
    return {
      available: false,
      ref: null,
      commit: null,
      diffFiles: [],
      reason: "ref '" + DIFF_BASE_REF + "' not found (no accepted baseline to diff against)"
    }
  }
  try {
    const changed = git(root, ['diff', '--name-only', commit]).split('\n').filter(Boolean)
    const untracked = git(root, ['ls-files', '--others', '--exclude-standard']).split('\n').filter(Boolean)
    return {
      available: true,
      ref: DIFF_BASE_REF,
      commit,
      diffFiles: [...new Set([...changed, ...untracked])].sort()
    }
  } catch (err) {
    return {
      available: false,
      ref: DIFF_BASE_REF,
      commit,
      diffFiles: [],
      reason: String((err as Error).message).split('\n')[0] ?? 'git diff failed'
    }
  }
}
