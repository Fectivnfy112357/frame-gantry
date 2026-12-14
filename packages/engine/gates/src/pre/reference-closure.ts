import { readFileSync, existsSync } from 'node:fs'
import { join } from 'node:path'
import { makeVerdict } from '../index.ts'
import { loadTheme } from './theme-contract.ts'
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
        // 只把**静态路径**当引用：注入的行内脚本里有 `url(#" + id + ")` 这类模板拼接，
        // 抽出来是 "# + id +"——它不是资产引用（没有这种路径），当成引用会把每个用渐变的工程
        // 都判成 REF-UNDECLARED。片段引用（#…）与 data:/blob: 也不是资产，同样跳过。
        if (!url) continue
        if (url.startsWith('#') || url.startsWith('data:') || url.startsWith('blob:')) continue
        if (/[\s+"'`]/.test(url)) continue
        out.push({ url, file: f, line: i + 1 })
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
 * 资产映射的静态解析（「映射必须以静态可解析的形态落在入口 HTML」）。
 * 编译器逐键写成 window.__renderSdkAssets["<cid>#<logicalPath>"] = "<url>"；
 * 这里按赋值语句逐条读出来——纯 JSON 字符串那种写法在扫描下不可见，所以不做 JSON.parse 兜底。
 */
function parseAssetMap(html: string) {
  const issues: Array<{ line: number; reason: string }> = []
  const out: Record<string, string> = {}
  for (const m of html.matchAll(/__renderSdkAssets\[("(?:[^"\\]|\\.)*")\]\s*=\s*("(?:[^"\\]|\\.)*")/g)) {
    try {
      const key = JSON.parse(m[1] as string) as string
      const url = JSON.parse(m[2] as string) as string
      out[key] = url
    } catch (error) {
      issues.push({ line: html.slice(0, m.index).split('\n').length, reason: String(error) })
    }
  }
  return { map: out, issues }
}

/** 入口 HTML 里的预取条目（rel=preload href）。 */
export function parsePreloads(html: string): string[] {
  const out: string[] = []
  for (const tag of html.matchAll(/<link\b[^>]*>/gi)) {
    const t = tag[0]
    if (!/rel\s*=\s*"?preload"?/i.test(t)) continue
    const href = /href\s*=\s*"([^"]+)"/i.exec(t)
    if (href) out.push(href[1] as string)
  }
  return out
}

/** 组件产物文本：按 componentClosure 的 bundleFile 读；没有闭包条目时返回 null（不猜文件名）。 */
function readComponentBundle(ctx: GateContext, componentId: string): { file: string; text: string } | null {
  const entry = ctx.artifact?.componentClosure?.find((e) => e.id === componentId)
  if (!entry) return null
  const p = join(ctx.workDir, entry.bundleFile)
  if (!existsSync(p)) return null
  return { file: entry.bundleFile, text: readFileSync(p, 'utf8') }
}

/**
 * 引用闭包：引用与声明一致性。
 *  (a) 落盘扫出的引用与 injectedResources 交叉（差异只告警，权威是落盘）
 *  (b) 只允许本地相对路径或已登记 CDN；不得 http://、不得越出项目根
 *  (c) 实际引用集合 ⊆ 被引用组件的 assets[] 声明（REF-UNDECLARED）
 *  (d)/required 资产必须出现在**该资产所属组件**的产物里（归属扫描），
 *      别人的产物里出现同一字符串不能替它作证；
 *  (e) 资产映射与计划双向一致（映射 ⊆ 计划、required ⊆ 映射），required 的 URL 必须进预取条目。
 */
export const referenceClosureGate: Gate = {
  id: 'G9',
  stage: 'A',
  title: '引用与声明一致性',
  run(ctx: GateContext) {
    const out = []
    const refs = scanDiskRefs(ctx.workDir)
    const cdn = loadCdnAllowlist(ctx.root)
    const declByComponent = new Map<string, Set<string>>()
    for (const a of ctx.plan.assets) {
      const set = declByComponent.get(a.componentId) ?? new Set<string>()
      set.add(a.logicalPath)
      declByComponent.set(a.componentId, set)
    }
    const declared = new Set<string>()
    for (const set of declByComponent.values()) for (const p of set) declared.add(p)
    // 主题包声明的字体：由 host template 注入 @font-face，出处是 theme.json 而不是 manifest.assets
    const projectAudio = new Set((ctx.project.audio ?? []).map((a) => String(a.src.split('/').pop())))
    const theme = loadTheme(ctx.root, ctx.project.theme.base, ctx.packagedComponentRoot)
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

    // (d) 归属扫描：required 资产必须在该资产所属组件的产物里出现
    for (const a of ctx.plan.assets) {
      if (!a.required) continue
      const bundle = readComponentBundle(ctx, a.componentId)
      if (!bundle) {
        out.push(
          makeVerdict({
            gateId: 'G9',
            ruleId: 'G9/REF-OWNER-UNVERIFIED',
            status: 'needs-evidence',
            objectKind: 'asset',
            objectId: a.logicalPath,
            field: 'artifact.componentClosure',
            current: 'no bundle for ' + a.componentId,
            limit: 'the owning component bundle so the gate can scan it itself',
            remediation: 'recompile so components/' + a.componentId + '.js is emitted, then re-run G9',
            evidence: 'out/components',
            stage: 'A',
            inputTrust: ['B'],
            semantic: 'F2'
          })
        )
        continue
      }
      if (!bundle.text.includes(a.logicalPath)) {
        out.push(
          makeVerdict({
            gateId: 'G9',
            ruleId: 'G9/REF-DECLARED-UNUSED',
            status: 'block',
            objectKind: 'asset',
            objectId: a.logicalPath,
            field: 'manifest.assets[].required',
            current: 'declared required but absent from ' + a.componentId + ' bundle',
            limit: 'a required asset must appear in its owning component bundle',
            remediation:
              'reference ' +
              a.logicalPath +
              ' from ' +
              a.componentId +
              ' (literal path via ctx.asset) or clear required',
            evidence: bundle.file,
            stage: 'A',
            inputTrust: ['B']
          })
        )
      }
    }

    // (e) 映射与预取：双向比对，required 的 URL 必须真的进预取条目
    const htmlPath = join(ctx.workDir, 'index.html')
    if (existsSync(htmlPath)) {
      const html = readFileSync(htmlPath, 'utf8')
      const { map, issues } = parseAssetMap(html)
      for (const issue of issues) {
        out.push(
          makeVerdict({
            gateId: 'G9',
            ruleId: 'G9/REF-MAP-INVALID',
            status: 'block',
            objectKind: 'asset',
            objectId: 'index.html:' + issue.line,
            field: 'index.html#__renderSdkAssets',
            current: issue.reason,
            limit: 'asset keys and URLs must be JSON string literals',
            remediation: 'regenerate the mapping with JSON-encoded keys and URLs',
            evidence: 'index.html:' + issue.line,
            stage: 'A',
            inputTrust: ['B']
          })
        )
      }
      const planned = new Set(ctx.plan.assets.map((a) => a.componentId + '#' + a.logicalPath))
      for (const key of Object.keys(map).sort()) {
        if (planned.has(key)) continue
        out.push(
          makeVerdict({
            gateId: 'G9',
            ruleId: 'G9/REF-MAP-UNDECLARED',
            status: 'block',
            objectKind: 'asset',
            objectId: key,
            field: 'index.html#__renderSdkAssets',
            current: key + ' -> ' + map[key],
            limit: 'mapping keys must be a subset of plan.assets',
            remediation: 'remove the mapping entry or declare the asset in the component manifest',
            evidence: 'index.html',
            stage: 'A',
            inputTrust: ['B']
          })
        )
      }
      const preloads = new Set(parsePreloads(html))
      for (const a of ctx.plan.assets) {
        if (!a.required) continue
        const key = a.componentId + '#' + a.logicalPath
        const url = map[key]
        if (!url) {
          out.push(
            makeVerdict({
              gateId: 'G9',
              ruleId: 'G9/REF-MAP-MISSING',
              status: 'block',
              objectKind: 'asset',
              objectId: key,
              field: 'index.html#__renderSdkAssets',
              current: 'required asset has no mapping entry',
              limit: 'every required asset must be in the asset map',
              remediation: 'emit the asset map entry for ' + key + ' during compile',
              evidence: 'index.html',
              stage: 'A',
              inputTrust: ['B']
            })
          )
          continue
        }
        if (!preloads.has(url)) {
          out.push(
            makeVerdict({
              gateId: 'G9',
              ruleId: 'G9/REF-PRELOAD-MISSING',
              status: 'block',
              objectKind: 'asset',
              objectId: url,
              field: 'index.html#/link[rel=preload]',
              current: 'no preload entry',
              limit: 'the required asset URL must appear as a preload resource',
              remediation: 'emit <link rel="preload" href="' + url + '"> for the required asset',
              evidence: 'index.html',
              stage: 'A',
              inputTrust: ['B']
            })
          )
        }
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
          current:
            refs.length + ' local references, all declared or host-injected; assetCount=' + ctx.plan.assets.length,
          limit: 'declared assets (owner-attributed) + asset map + preload + host allowlist',
          stage: 'A',
          inputTrust: ['B']
        })
      )
    return out
  }
}
