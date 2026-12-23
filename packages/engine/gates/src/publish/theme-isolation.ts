import { publicationIssue } from './matrix.ts'
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs'
import { join, relative, sep } from 'node:path'
import { sha256Hex } from '@framegantry/schema'
import type { ComponentManifest } from '@framegantry/schema'
import { isRegisteredFinding, lintThemeSources } from '@framegantry/compiler'
import type { LintThemeFinding, LintThemeSource } from '@framegantry/compiler'
import { listComponents } from '@framegantry/registry'
import { makeVerdict } from '../index.ts'
import type { Gate, GateContext } from '../index.ts'

/** 递归收集 src 下的源文件，返回真实相对路径（证据必须指得到文件，不能是合成名）。 */
function readSrc(dir: string, rel = ''): Array<{ rel: string; text: string }> {
  const base = join(dir, 'src', rel)
  if (!existsSync(base) || !statSync(base).isDirectory()) return []
  const out: Array<{ rel: string; text: string }> = []
  for (const name of readdirSync(base)) {
    const childRel = rel ? rel + '/' + name : name
    const abs = join(dir, 'src', childRel)
    if (statSync(abs).isDirectory()) {
      out.push(...readSrc(dir, childRel))
      continue
    }
    if (!/\.(ts|js|mjs|css)$/.test(name)) continue
    out.push({ rel: childRel, text: readFileSync(abs, 'utf8') })
  }
  return out
}

/** 库尺度采集：只取 registry 索引里的成员（.fixture 故障夹具已在 listComponents 排除）。 */
function scanLibrary(root: string) {
  const library: Array<{ id: string; version: string; dir: string; files: number }> = []

  const out: LintThemeSource[] = []
  for (const c of listComponents(root)) {
    const m = JSON.parse(readFileSync(join(c.dir, 'manifest.json'), 'utf8')) as ComponentManifest
    const files = readSrc(c.dir)
    library.push({ dir: c.dir, id: m.id, version: m.version, files: files.length })
    for (const f of files) {
      out.push({
        // 证据必须指得到磁盘上的文件：用仓库相对的真实路径（含分组目录 components/<group>/<name>/src/...）。
        file: relative(root, join(c.dir, 'src', f.rel))
          .split(sep)
          .join('/'),
        source: f.text,
        consumes: m.themeTokens.consumes,
        optional: m.themeTokens.optional ?? [],
        modality: m.modality
      })
    }
  }
  return { sources: out, library }
}
export function collectLibrarySources(root: string): LintThemeSource[] {
  return scanLibrary(root).sources
}

/**
 * 主题隔离：主题不写死审计（库尺度，判据 ①–④）。
 * ① LINT-THEME-001..007 未登记命中 === 0（block；007 = 直接构造三维材质）
 * ② 浏览器执行、守卫和同内容跨主题像素对照
 * ③ themeOverrides 只记录 digest/比值，不设阈值、不阻断
 * ④ 每个 override 必须带 reason（记录项）
 */
export const themeIsolationGate: Gate = {
  id: 'G29',
  stage: 'PUB',
  title: '主题不写实审计',
  run(ctx: GateContext) {
    const out = []
    const tokens = ctx.artifact?.themeResolved?.tokens
    if (!tokens || Object.keys(tokens).length === 0) {
      return [
        makeVerdict({
          gateId: 'G29',
          ruleId: 'G29/PUB-NO-THEME',
          status: 'needs-evidence',
          objectKind: 'env',
          objectId: 'theme',
          field: 'artifact.themeResolved.tokens',
          current: 'no resolved theme tokens',
          limit: 'resolved theme used by the build',
          remediation: 'run the publish audit after a compile that embeds themeResolved',
          evidence: 'out/plan.json#/components',
          stage: 'PUB',
          inputTrust: ['B'],
          semantic: 'F2'
        })
      ]
    }

    const sdkVersion = ctx.plan.sdkVersion
    const { sources, library } = scanLibrary(ctx.root)
    const findings: LintThemeFinding[] = lintThemeSources({ themeTokens: tokens, sources })
    const unregistered = findings.filter((f) => !isRegisteredFinding(f, ctx.lintWaivers ?? [], sdkVersion))
    for (const f of unregistered.slice(0, 20)) {
      out.push(
        makeVerdict({
          gateId: 'G29',
          ruleId: 'G29/PUB-THEME-LITERAL',
          status: 'block',
          objectKind: 'component',
          objectId: f.file,
          field: f.file + ':' + f.line,
          current: f.ruleId + (f.token ? ' ' + f.token : '') + ' ' + f.text.slice(0, 40),
          limit: '0 unregistered LINT-THEME-001..007 hits across the library',
          remediation:
            'use ctx.style/fill/stroke/text/material/light/post with a declared token, or register a 3-element waiver',
          evidence: f.file + ':' + f.line,
          stage: 'PUB',
          inputTrust: ['B']
        })
      )
    }
    if (unregistered.length > 20) {
      out.push(
        makeVerdict({
          gateId: 'G29',
          ruleId: 'G29/PUB-THEME-LITERAL',
          status: 'block',
          objectKind: 'component',
          objectId: 'library',
          field: 'components/**',
          current: unregistered.length + ' unregistered hits (' + (unregistered.length - 20) + ' not listed)',
          limit: '0',
          remediation: 'fix the remaining literal hits; the first 20 are listed as separate verdicts',
          evidence: 'components/**',
          stage: 'PUB',
          inputTrust: ['B']
        })
      )
    }

    if (!sources.length)
      out.push(
        makeVerdict({
          gateId: 'G29',
          ruleId: 'G29/PUB-THEME-EVIDENCE',
          status: 'needs-evidence',
          objectKind: 'component',
          objectId: 'library',
          field: 'sources',
          current: 'empty',
          limit: 'component source files',
          remediation: 'provide the component library',
          evidence: 'components',
          stage: 'PUB',
          inputTrust: ['B']
        })
      )
    for (const component of library) {
      const { version } = component
      const matches =
        ctx.publish?.contractTests?.filter((r) => r.componentId === component.id && r.version === version) ?? []
      const issue =
        matches.length === 1 ? publicationIssue(matches[0]!.runs, true, component.dir) : 'missing or ambiguous report'
      if (issue || !component.files)
        out.push(
          makeVerdict({
            gateId: 'G29',
            ruleId: 'G29/PUB-THEME-EVIDENCE',
            status:
              issue === 'stale component build' || issue === 'unchanged pixels' || issue === 'failed run'
                ? 'block'
                : 'needs-evidence',
            objectKind: 'component',
            objectId: component.id + '@' + version,
            field: 'contractTests',
            current: issue ?? 'missing source',
            limit: 'runtime guard and different pixels under different themes',
            remediation: 'regenerate component contracts',
            evidence: 'components/registry/contract-tests.json',
            stage: 'PUB',
            inputTrust: ['B', 'X']
          })
        )
    }

    // ③④ themeOverrides：只记录，不设阈值；缺 reason 是记录项
    const overrides = ctx.project.theme?.overrides ?? {}
    const names = Object.keys(overrides)
    if (names.length > 0) {
      const digest = sha256Hex(JSON.stringify(names.sort().map((n) => [n, overrides[n]])))
      out.push(
        makeVerdict({
          gateId: 'G29',
          ruleId: 'G29/OVERRIDE-RECORDED',
          status: 'pass',
          objectKind: 'project',
          objectId: ctx.plan.compositionId,
          field: 'theme.overrides',
          current: names.length + ' override(s), digest ' + digest.slice(0, 12),
          limit: 'record only: no threshold, no block (ARCH 6.5)',
          evidence: 'out/plan.json#/thresholds',
          stage: 'PUB',
          inputTrust: ['D']
        })
      )
      const reasons = ctx.themeOverrideReasons ?? {}
      for (const n of names) {
        if (reasons[n] !== undefined && reasons[n]!.trim()) continue
        out.push(
          makeVerdict({
            gateId: 'G29',
            ruleId: 'G29/OVERRIDE-NO-REASON',
            status: 'warn',
            objectKind: 'project',
            objectId: ctx.plan.compositionId,
            field: 'theme.overrides[' + n + '].reason',
            current: 'missing',
            limit: 'every override carries a reason (record item)',
            evidence: 'plan.json#/theme',
            stage: 'PUB',
            inputTrust: ['D'],
            semantic: 'F4'
          })
        )
      }
    }

    if (!out.some((v) => v.status === 'block' || v.status === 'needs-evidence' || v.status === 'needs-threshold')) {
      out.push(
        makeVerdict({
          gateId: 'G29',
          ruleId: 'G29/PUB-OK',
          status: 'pass',
          objectKind: 'component',
          objectId: 'library',
          field: 'components/**',
          current:
            sources.length + ' files scanned, 0 unregistered literal hits, runtime and theme comparisons verified',
          limit: 'library-wide theme discipline',
          evidence: 'components',
          stage: 'PUB',
          inputTrust: ['B', 'X']
        })
      )
    }
    return out
  }
}
