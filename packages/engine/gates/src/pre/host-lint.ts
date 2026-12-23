import { spawnSync } from 'node:child_process'
import { join } from 'node:path'
import { makeVerdict } from '../index.ts'
import type { Gate, GateContext } from '../index.ts'

export interface LintFindingShape {
  severity?: string
  level?: string
  rule?: string
  code?: string
  file?: string
  line?: number
  message?: string
}

/** 白名单：只允许三项 warning（宿主静态检查），其余 warning 一律 block。 */
export const ALLOWED_LINT_WARNINGS = ['gpu_stall_readpixels', 'pcfsoft_deprecated', 'favicon_404'] as const

export function runLint(
  repoRoot: string,
  workDir: string
): { ok: boolean; errorCount: number; warningCount: number; findings: LintFindingShape[]; version: string } {
  const bin = join(repoRoot, 'node_modules/hyperframes/bin/hyperframes.mjs')
  // lint 在有 error 时以非 0 退出，但 --json 仍会写出完整报告：必须按 stdout 解析，
  // 不能把「退出码非 0」当成「工具不可用」（否则 宿主静态检查 会永久 not-implemented）。
  const res = spawnSync(process.execPath, [bin, 'lint', workDir, '--json'], { encoding: 'utf8', timeout: 120000 })
  const json = res.stdout ?? ''
  if (!json.trim()) throw new Error('hyperframes lint produced no JSON: ' + String(res.stderr).slice(0, 200))
  const parsed = JSON.parse(json) as {
    ok?: boolean
    errorCount?: number
    warningCount?: number
    findings?: LintFindingShape[]
    _meta?: { version?: string }
  }
  if (typeof parsed.ok !== 'boolean' || !Number.isInteger(parsed.errorCount) || !Number.isInteger(parsed.warningCount))
    throw new Error('invalid lint observation')
  if (
    parsed.errorCount! < 0 ||
    parsed.warningCount! < 0 ||
    (!parsed.ok && parsed.errorCount === 0) ||
    !Array.isArray(parsed.findings) ||
    parsed.warningCount !== parsed.findings.filter((f) => (f.severity ?? f.level) === 'warning').length
  )
    throw new Error('inconsistent lint counts')
  return {
    ok: parsed.ok,
    errorCount: parsed.errorCount ?? 0,
    warningCount: parsed.warningCount ?? 0,
    findings: parsed.findings ?? [],
    version: parsed._meta?.version ?? 'unknown'
  }
}

export const hostLintGate: Gate = {
  id: 'G7',
  stage: 'A',
  title: 'lint',
  run(ctx: GateContext) {
    const out = []
    let result: ReturnType<typeof runLint>
    try {
      result = runLint(ctx.toolchainRoot ?? ctx.root, ctx.workDir)
    } catch (err) {
      return [
        makeVerdict({
          gateId: 'G7',
          ruleId: 'G7/LINT-TOOL',
          status: 'not-implemented',
          objectKind: 'gate',
          objectId: 'G7',
          field: 'hyperframes lint',
          current: (err as Error).message.slice(0, 120),
          limit: 'hyperframes lint must run',
          remediation: 'install hyperframes@0.10.17 so lint can run; do not treat the missing tool as a pass',
          evidence: 'node_modules/hyperframes',
          stage: 'A',
          inputTrust: ['X'],
          semantic: 'F2'
        })
      ]
    }
    if (result.errorCount > 0) {
      const first = result.findings.find((f) => (f.severity ?? f.level) === 'error')
      out.push(
        makeVerdict({
          gateId: 'G7',
          ruleId: 'G7/LINT-ERROR',
          status: 'block',
          objectKind: 'project',
          objectId: ctx.project.id,
          field: 'lint.currentFile',
          current: String(result.errorCount) + ' errors: ' + (first?.rule ?? first?.code ?? 'unknown'),
          limit: '0 errors',
          remediation:
            'fix the lint error reported for ' +
            (first?.file ?? 'the composition') +
            ' (e.g. add the missing media id)',
          evidence: 'out/lint.json#/findings',
          measuredBy: 'hyperframes@' + result.version,
          stage: 'A',
          inputTrust: ['X']
        })
      )
    }
    for (const f of result.findings) {
      if ((f.severity ?? f.level) !== 'warning') continue
      const rule = f.rule ?? f.code ?? 'unknown'
      if ((ALLOWED_LINT_WARNINGS as ReadonlyArray<string>).includes(rule)) continue
      out.push(
        makeVerdict({
          gateId: 'G7',
          ruleId: 'G7/LINT-WARN-UNLISTED',
          status: 'block',
          objectKind: 'project',
          objectId: ctx.project.id,
          field: 'lint.' + rule,
          current: String(f.message ?? rule),
          limit: 'warning must be in the closed whitelist ' + ALLOWED_LINT_WARNINGS.join('|'),
          remediation: 'fix the warning or add it to ALLOWED_LINT_WARNINGS with a justification',
          evidence: String(f.file ?? 'out/lint.json') + ':' + String(f.line ?? 0),
          measuredBy: 'hyperframes@' + result.version,
          stage: 'A',
          inputTrust: ['X']
        })
      )
    }
    for (const f of result.findings) {
      if ((f.severity ?? f.level) !== 'warning') continue
      const rule = f.rule ?? f.code
      if (!rule || !(ALLOWED_LINT_WARNINGS as readonly string[]).includes(rule)) continue
      out.push(
        makeVerdict({
          gateId: 'G7',
          ruleId:
            rule === 'favicon_404'
              ? 'G7/LINT-WARN-FAVICON'
              : rule === 'pcfsoft_deprecated'
                ? 'G7/LINT-WARN-PCF'
                : 'G7/LINT-WARN-GPU-STALL',
          status: 'warn',
          objectKind: 'project',
          objectId: ctx.project.id,
          current: rule,
          limit: '0 non-whitelisted warnings',
          measuredBy: 'hyperframes@' + result.version,
          stage: 'A',
          inputTrust: ['X']
        })
      )
    }
    if (out.length === 0)
      out.push(
        makeVerdict({
          gateId: 'G7',
          ruleId: 'G7/LINT-OK',
          status: 'pass',
          objectKind: 'project',
          objectId: ctx.project.id,
          current: '0 errors, 0 warnings',
          limit: '0 errors',
          measuredBy: 'hyperframes@' + result.version,
          stage: 'A',
          inputTrust: ['X']
        })
      )
    return out
  }
}
