import { currentComponentDigest } from '@framegantry/compiler'
import type { ContractTestRun } from '@framegantry/schema'

export function matrixIssue(runs: ContractTestRun[], comparePixels: boolean) {
  const themes = new Set(runs.map((r) => r.theme))
  const subjects = new Set(runs.map((r) => r.subject))
  const cells = new Set(runs.map((r) => JSON.stringify([r.theme, r.subject])))
  if (themes.size < 2 || subjects.size < 2 || cells.size !== runs.length || cells.size !== themes.size * subjects.size)
    return 'incomplete or duplicate theme/content pairs'
  const valid = (s: unknown) => typeof s === 'string' && /^[0-9a-f]{64}$/.test(s) && !/^0+$/.test(s)
  if (
    runs.some(
      (r) =>
        !r.theme?.trim() ||
        !r.subject?.trim() ||
        !valid(r.themeDigest) ||
        !valid(r.contentDigest) ||
        !valid(r.moduleDigest) ||
        !valid(r.sceneDigest) ||
        !valid(r.pixelDigest) ||
        !r.verdicts?.includes('G3/THEME-GUARD-OK=pass') ||
        !r.verdicts.every((v) => v.endsWith('=pass'))
    )
  )
    return 'missing runtime evidence'
  if (new Set(runs.map((r) => r.moduleDigest)).size !== 1) return 'different component builds'
  if (
    new Set(runs.map((r) => r.contentDigest)).size !== subjects.size ||
    new Set(runs.map((r) => r.themeDigest)).size !== themes.size
  )
    return 'duplicate content or theme'
  for (const t of themes) {
    if (new Set(runs.filter((r) => r.theme === t).map((r) => r.sceneDigest)).size < 2)
      return 'unchanged scene across content'
    if (new Set(runs.filter((r) => r.theme === t).map((r) => r.themeDigest)).size !== 1) return 'inconsistent theme'
  }
  for (const s of subjects) {
    const matching = runs.filter((r) => r.subject === s)
    if (new Set(matching.map((r) => r.contentDigest)).size !== 1) return 'inconsistent content'
    if (comparePixels && new Set(matching.map((r) => r.pixelDigest)).size < 2) return 'unchanged pixels'
  }
  return runs.some((r) => r.passed !== true) ? 'failed run' : null
}

export function publicationIssue(runs: ContractTestRun[], comparePixels: boolean, dir: string | undefined) {
  const issue = matrixIssue(runs, comparePixels)
  if (issue) return issue
  if (!dir) return 'missing component build'
  try {
    return currentComponentDigest(dir) === runs[0]!.moduleDigest ? null : 'stale component build'
  } catch (error) {
    return 'cannot rebuild component: ' + String(error)
  }
}
