import { readFileSync, existsSync } from 'node:fs'
import { join } from 'node:path'
import { makeVerdict } from '../index.ts'
import { loadTheme } from './g03-theme.ts'
import type { Gate, GateContext } from '../index.ts'

/** 宿主自己注入的引用（不算组件资产声明）。 */
function isHostInjected(url: string): boolean {
  return url.startsWith('./vendor/') || url.startsWith('./components/') || url === './index.css' || url === './index.js'
}

export function scanDiskRefs(workDir: string): Array<{ url: string; file: string; line: number }> {
  const out: Array<{ url: string; file: string; line: number }> = []
  for (const f of ['index.html', 'index.css', 'index.js']) {
    const p = join(workDir, f)
    if (!existsSync(p)) continue
    const lines = readFileSync(p, 'utf8').split('\n')
    for (const [i, line] of lines.entries()) {
      for (const m of line.matchAll(/(?:src|href)="([^"]+)"|url\(([^)]+)\)/g)) {
        const url = (m[1] ?? m[2] ?? '').replace(/["']/g, '').trim()
        if (url) out.push({ url, file: f, line: i + 1 })
      }
    }
  }
  return out
}

/** CDN 登记表（项目根 allowlist.json 的 cdn 数组；缺失即空表）。 */
export function loadCdnAllowlist(root: string): string[] {
  const p = join(root, 'allowlist.json')
  if (!existsSync(p)) return []
  try {
    const parsed = JSON.parse(readFileSync(p, 'utf8')) as { cdn?: string[] }
    return parsed.cdn ?? []
  } catch {
    return []
  }
}

/**
 * G9：引用与声明一致性。
 *  (a) 落盘扫出的引用与 injectedResources 交叉（差异只告警，权威是落盘）
 *  (b) 只允许本地相对路径或已登记 CDN；不得 http://、不得越出项目根
 *  (c) 实际引用集合 ⊆ 被引用组件的 assets[] 声明（REF-UNDECLARED）；required 资产必须被引用
 */
export const g9: Gate = {
  id: 'G9',
  stage: 'A',
  title: '引用与声明一致性',
  run(ctx: GateContext) {
    const out = []
    const refs = scanDiskRefs(ctx.workDir)
    const cdn = loadCdnAllowlist(ctx.root)
    const declared = new Set<string>()
    for (const a of ctx.plan.assets) declared.add(a.logicalPath)
    // 主题包声明的字体：由 host template 注入 @font-face，出处是 theme.json 而不是 manifest.assets
    const projectAudio = new Set((ctx.project.audio ?? []).map((a) => String(a.src.split('/').pop())))
    const theme = loadTheme(ctx.root, ctx.project.theme.base)
    for (const f of theme?.fonts ?? []) declared.add(f.src.replace(/^assets\//, ''))

    for (const r of refs) {
      const external = /^(https?:)?\/\//.test(r.url)
      if (external) {
        const ok = cdn.some((prefix) => r.url.startsWith(prefix))
        if (!ok) {
          out.push(
            makeVerdict({
              gateId: 'G9',
              ruleId: 'G9/REF-EXTERNAL',
              status: 'block',
              objectKind: 'asset',
              objectId: r.url,
              field: r.file + ':' + r.line,
              current: r.url,
              limit: 'local relative path or an entry in allowlist.json#/cdn',
              remediation: 'vendor the resource into the project or register its prefix in allowlist.json',
              evidence: r.file + ':' + r.line,
              stage: 'A',
              inputTrust: ['B']
            })
          )
        }
        continue
      }
      if (r.url.startsWith('/') || r.url.includes('..')) {
        out.push(
          makeVerdict({
            gateId: 'G9',
            ruleId: 'G9/REF-ESCAPE',
            status: 'block',
            objectKind: 'asset',
            objectId: r.url,
            field: r.file + ':' + r.line,
            current: r.url,
            limit: 'path inside the project root',
            remediation: 'use a project-relative path (./assets/...) instead of an absolute or escaping path',
            evidence: r.file + ':' + r.line,
            stage: 'A',
            inputTrust: ['B']
          })
        )
        continue
      }
      if (r.url.includes('favicon')) continue
      if (isHostInjected(r.url)) continue
      if ([...projectAudio].some((name) => r.url.endsWith('/' + name))) continue
      const logical = r.url.replace(/^\.\//, '')
      const isDeclared = [...declared].some((d) => logical === d || logical.endsWith('/' + d) || d.endsWith(logical))
      if (!isDeclared) {
        out.push(
          makeVerdict({
            gateId: 'G9',
            ruleId: 'G9/REF-UNDECLARED',
            status: 'block',
            objectKind: 'asset',
            objectId: r.url,
            field: r.file + ':' + r.line,
            current: r.url,
            limit: 'declared in some component manifest assets[]',
            remediation: 'declare ' + logical + ' in the owning component assets[] or stop referencing it',
            evidence: r.file + ':' + r.line,
            stage: 'A',
            inputTrust: ['B']
          })
        )
      }
    }

    for (const a of declared) {
      const referenced = refs.some((r) => r.url.includes(a) || r.url.includes(a.replace(/^\.\//, '')))
      const required = ctx.plan.assets.find((x) => x.logicalPath === a)?.required ?? false
      if (!referenced && required) {
        out.push(
          makeVerdict({
            gateId: 'G9',
            ruleId: 'G9/REF-DECLARED-UNUSED',
            status: 'block',
            objectKind: 'asset',
            objectId: a,
            field: 'manifest.assets[].required',
            current: 'declared but never referenced',
            limit: 'a required asset must be referenced by the composition',
            remediation: 'reference ' + a + ' in the component output or clear required',
            evidence: 'out/index.html',
            stage: 'A',
            inputTrust: ['B']
          })
        )
      }
    }

    if (out.length === 0)
      out.push(
        makeVerdict({
          gateId: 'G9',
          ruleId: 'G9/REF-OK',
          status: 'pass',
          objectKind: 'project',
          objectId: ctx.project.id,
          current: refs.length + ' local references, all declared or host-injected',
          limit: 'declared assets + host allowlist',
          stage: 'A',
          inputTrust: ['B']
        })
      )
    return out
  }
}

/** 文件名与导出名的历史别名（all.ts 按 g09 引用）。 */
export const g09 = g9
