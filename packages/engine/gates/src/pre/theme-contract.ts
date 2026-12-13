import { existsSync, readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { manifestKey } from '@framegantry/schema'
import type { Theme } from '@framegantry/schema'
import { resolveTheme } from '@framegantry/compiler'
import { COMPONENT_GROUPS, COMPONENT_ROOT } from '@framegantry/registry'
import { makeVerdict } from '../index.ts'
import type { Gate, GateContext } from '../index.ts'

export function loadTheme(root: string, id: string, packagedComponentRoot?: string): Theme | null {
  const projectPath = join(root, 'components/themes', id, 'theme.json')
  const packagedPath = packagedComponentRoot ? join(packagedComponentRoot, 'themes', id, 'theme.json') : null
  const path = existsSync(projectPath) ? projectPath : packagedPath
  if (!path || !existsSync(path)) return null
  return JSON.parse(readFileSync(path, 'utf8')) as Theme
}

/** LINT-THEME-001：组件源码里的字面色值。只扫 components/<group>/<id>/src，不扫 node_modules。 */
export function scanColorLiterals(root: string): Array<{ file: string; line: number; text: string }> {
  const hits: Array<{ file: string; line: number; text: string }> = []
  for (const g of COMPONENT_GROUPS) {
    const dir = join(root, COMPONENT_ROOT, g)
    if (!existsSync(dir)) continue
    for (const name of readdirSync(dir)) {
      const src = join(dir, name, 'src/index.ts')
      if (!existsSync(src)) continue
      const lines = readFileSync(src, 'utf8').split('\n')
      for (const [i, line] of lines.entries()) {
        if (/#[0-9a-fA-F]{3,8}\b|rgba?\(/.test(line) && !line.includes('// theme-ok')) {
          hits.push({ file: 'components/' + g + '/' + name + '/src/index.ts', line: i + 1, text: line.trim() })
        }
      }
    }
  }
  return hits
}

export const themeContractGate: Gate = {
  id: 'G3',
  stage: 'A',
  title: '主题（3a 静态）',
  run(ctx: GateContext) {
    const out = []
    const theme = loadTheme(ctx.root, ctx.project.theme.base, ctx.packagedComponentRoot)
    if (!theme) {
      return [
        makeVerdict({
          gateId: 'G3',
          ruleId: 'G3/THEME-UNAVAILABLE',
          status: 'needs-evidence',
          objectKind: 'project',
          objectId: ctx.project.id,
          field: 'theme.base',
          current: String(ctx.project.theme.base),
          limit: 'existing components/themes/<id>/theme.json',
          remediation:
            'add components/themes/' +
            String(ctx.project.theme.base) +
            '/theme.json or point theme.base at an existing theme',
          evidence: 'components/themes/' + String(ctx.project.theme.base),
          stage: 'A',
          inputTrust: ['B'],
          semantic: 'F2'
        })
      ]
    }
    let resolved: ReturnType<typeof resolveTheme> | null = null
    try {
      resolved = resolveTheme(theme, ctx.project.theme.overrides)
    } catch (err) {
      const e = err as { code?: string; token?: string }
      out.push(
        makeVerdict({
          gateId: 'G3',
          ruleId: 'G3/THEME-' + (e.code ?? 'UNRESOLVED'),
          status: 'block',
          objectKind: 'project',
          objectId: ctx.project.id,
          field: 'theme.overrides.' + String(e.token),
          current: String(e.code),
          limit: 'resolvable token in theme ' + theme.id,
          remediation:
            'add ' +
            String(e.token) +
            ' to components/themes/' +
            theme.id +
            '/theme.json semantic tokens or remove the override',
          evidence: 'components/themes/' + theme.id + '/theme.json',
          stage: 'A',
          inputTrust: ['B']
        })
      )
    }
    if (resolved && ctx.artifact) {
      const a = ctx.artifact.themeResolved.tokens
      const b = resolved.tokens
      const keys = new Set([...Object.keys(a), ...Object.keys(b)])
      const diff = [...keys].filter((k) => a[k] !== b[k])
      if (diff.length) {
        out.push(
          makeVerdict({
            gateId: 'G3',
            ruleId: 'G3/THEME-MISMATCH',
            status: 'block',
            objectKind: 'project',
            objectId: ctx.project.id,
            field: 'themeResolved.tokens',
            current: diff.slice(0, 5).join(','),
            limit: 'identical to independently recomputed theme',
            remediation: 'recompile so injected theme equals components/themes/' + theme.id + ' + overrides',
            evidence: 'out/index.html:style',
            stage: 'A',
            inputTrust: ['B']
          })
        )
      } else {
        out.push(
          makeVerdict({
            gateId: 'G3',
            ruleId: 'G3/THEME-OK',
            status: 'pass',
            objectKind: 'project',
            objectId: ctx.project.id,
            current: String(diff.length) + ' mismatched tokens',
            limit: '0',
            stage: 'A',
            inputTrust: ['B']
          })
        )
      }
    }
    if (resolved) {
      for (const c of ctx.plan.components) {
        const m = ctx.manifestSet.get(manifestKey(c.id, c.version))
        if (!m) continue
        for (const t of m.themeTokens.consumes) {
          if (!(t in resolved.tokens) && !(m.themeTokens.optional ?? []).includes(t)) {
            out.push(
              makeVerdict({
                gateId: 'G3',
                ruleId: 'G3/THEME-UNRESOLVED',
                status: 'block',
                objectKind: 'component',
                objectId: c.id + '@' + c.version,
                field: 'manifest.themeTokens.consumes',
                current: t,
                limit: 'must exist in theme.' + theme.id,
                remediation: 'add ' + t + ' to theme.' + theme.id + ' semantic tokens or remove it from consumes',
                evidence: 'manifest.json#/themeTokens/consumes',
                stage: 'A',
                inputTrust: ['B']
              })
            )
          }
        }
      }
    }
    for (const hit of scanColorLiterals(ctx.root)) {
      out.push(
        makeVerdict({
          gateId: 'G3',
          ruleId: 'G3/THEME-LITERAL',
          status: 'block',
          objectKind: 'component',
          objectId: hit.file,
          field: hit.text,
          current: 'literal color in component source',
          limit: 'use a semantic token via ctx.style()',
          remediation: 'replace the literal color with the matching semantic token role',
          evidence: hit.file + ':' + hit.line,
          stage: 'A',
          inputTrust: ['B']
        })
      )
    }
    return out.length
      ? out
      : [
          makeVerdict({
            gateId: 'G3',
            ruleId: 'G3/THEME-OK',
            status: 'pass',
            objectKind: 'project',
            objectId: ctx.project.id,
            current: 'theme resolved',
            limit: 'theme resolved',
            stage: 'A',
            inputTrust: ['B']
          })
        ]
  }
}
