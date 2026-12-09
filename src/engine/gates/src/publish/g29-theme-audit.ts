import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs'
import { join, relative } from 'node:path'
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
export function collectLibrarySources(root: string): LintThemeSource[] {
  const out: LintThemeSource[] = []
  for (const c of listComponents(root)) {
    const m = JSON.parse(readFileSync(join(c.dir, 'manifest.json'), 'utf8')) as ComponentManifest
    for (const f of readSrc(c.dir)) {
      out.push({
        // 证据必须指得到磁盘上的文件：用仓库相对的真实路径（含分组目录 src/components/<group>/<name>/src/...）。
        file: relative(root, join(c.dir, 'src', f.rel)),
        source: f.text,
        consumes: m.themeTokens.consumes,
        optional: m.themeTokens.optional ?? [],
        modality: m.modality
      })
    }
  }
  return out
}

function semverLt(a: string, b: string): boolean {
  const pa = a.split('.').map(Number)
  const pb = b.split('.').map(Number)
  for (let i = 0; i < 3; i++) {
    const x = pa[i] ?? 0
    const y = pb[i] ?? 0
    if (x !== y) return x < y
  }
  return false
}

/**
 * G29：主题不写死审计（库尺度，§4.3 判据 ①–④）。
 * ① LINT-THEME-001..007 未登记命中 === 0（block；007 = 直接构造三维材质）
 * ② ctx.raw 调用 === 0，非 0 时每个调用点要三要素 waiver；计数缺失 → needs-evidence（不得当 0）
 * ③ themeOverrides 只记录 digest/比值，不设阈值、不阻断
 * ④ 每个 override 必须带 reason（记录项）
 */
export const g29: Gate = {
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
    const sources = collectLibrarySources(ctx.root)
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
          field: 'src/components/**',
          current: unregistered.length + ' unregistered hits (' + (unregistered.length - 20) + ' not listed)',
          limit: '0',
          remediation: 'fix the remaining literal hits; the first 20 are listed as separate verdicts',
          evidence: 'src/components/**',
          stage: 'PUB',
          inputTrust: ['B']
        })
      )
    }

    // ② ctx.raw 运行期计数（X 类；缺失不得当 0）
    const raw = ctx.rawCalls
    if (raw === undefined || raw === null) {
      out.push(
        makeVerdict({
          gateId: 'G29',
          ruleId: 'G29/PUB-RAW-COUNTS-MISSING',
          status: 'needs-evidence',
          objectKind: 'env',
          objectId: 'rawCalls',
          field: 'raw-calls.json',
          current: 'no observation channel',
          limit: 'per-call counts from the injected stub',
          remediation: 'keep --debug so the host records __renderSdk:raw-call lines, then re-run',
          evidence: 'out/raw-calls.json',
          stage: 'PUB',
          inputTrust: ['X'],
          semantic: 'F2'
        })
      )
    } else {
      for (const call of raw.filter((c) => c.count > 0 && c.file === 'unmapped')) {
        out.push(
          makeVerdict({
            gateId: 'G29',
            ruleId: 'G29/PUB-RAW-UNMAPPED',
            status: 'needs-evidence',
            objectKind: 'component',
            objectId: call.instancePath,
            field: 'raw-calls.json#/file',
            current: call.count + ' call(s) without a source position',
            limit: 'a mapped file:line so the waiver can be matched',
            remediation: 'keep the component sourcemap so ctx.raw calls can be mapped back to src/index.ts',
            evidence: 'out/raw-calls.json',
            stage: 'PUB',
            inputTrust: ['X'],
            semantic: 'F2'
          })
        )
      }
      for (const call of raw.filter((c) => c.count > 0 && c.file !== 'unmapped')) {
        const target = call.file + ':' + call.line
        const waived = (ctx.overrides.waivers ?? []).some(
          (w) =>
            w.gateId === 'G29' &&
            w.target === target &&
            Boolean(w.subject && w.approver && w.expiresAtVersion) &&
            w.subject !== w.approver &&
            !semverLt(w.expiresAtVersion, sdkVersion)
        )
        if (waived) continue
        out.push(
          makeVerdict({
            gateId: 'G29',
            ruleId: 'G29/PUB-THEME-RAW-CALLS',
            status: 'block',
            objectKind: 'component',
            objectId: call.instancePath,
            field: target + ' ctx.raw',
            current: call.count + ' calls',
            limit: '0 or a 3-element waiver',
            remediation:
              "replace ctx.raw with ctx.fill('color.accent') or register a waiver approved by the theme maintainer",
            evidence: target,
            stage: 'PUB',
            inputTrust: ['X']
          })
        )
      }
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
          field: 'src/components/**',
          current: sources.length + ' files scanned, 0 unregistered literal hits, 0 ctx.raw calls',
          limit: 'library-wide theme discipline',
          evidence: 'src/components',
          stage: 'PUB',
          inputTrust: ['B', 'X']
        })
      )
    }
    return out
  }
}
