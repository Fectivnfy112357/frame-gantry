import type { LintThemeFinding, LintThemeRuleId, RegisteredWaiver } from './lint-theme-types.ts'
export type { LintThemeFinding, LintThemeRuleId, RegisteredWaiver } from './lint-theme-types.ts'

export interface LintThemeSource {
  file: string
  source: string
  consumes: string[]
  optional?: string[]
  modality?: string
}

export interface LintThemeInput {
  themeTokens: Record<string, string>
  sources: LintThemeSource[]
}

const GENERIC_FAMILIES = ['serif', 'sans-serif', 'monospace']

const KEBAB_NUMERIC = [
  'font-size',
  'letter-spacing',
  'line-height',
  'gap',
  'margin',
  'padding',
  'border-radius',
  'stroke-width',
  'grid-template-columns',
  'grid-template-rows',
  'grid-gap',
  'grid-column',
  'grid-row',
  'grid-column-gap',
  'grid-row-gap'
]

const CAMEL_NUMERIC: Record<string, string> = {
  fontSize: 'font-size',
  letterSpacing: 'letter-spacing',
  lineHeight: 'line-height',
  borderRadius: 'border-radius',
  strokeWidth: 'stroke-width'
}

/** '//' 才算行注释，且必须前面不是 ':'（避免把 https:// 当注释）；'#' 是色值不是注释。 */
function stripLineComment(line: string): string {
  const m = line.match(/(^|[^:])\/\//)
  if (!m || m.index === undefined) return line
  return line.slice(0, m.index + m[1]!.length)
}

export function lintSource(input: LintThemeSource, themeTokens: Record<string, string>): LintThemeFinding[] {
  const found: Array<{ line: number; order: number; f: LintThemeFinding }> = []
  const declared = new Set([...input.consumes, ...(input.optional ?? [])])
  const lines = input.source.split('\n')
  const themeValues = Object.entries(themeTokens)
    .filter(([k]) => k.startsWith('type.family.'))
    .map(([, v]) => v)

  const push = (ruleId: LintThemeRuleId, line: number, order: number, text: string, token?: string) => {
    found.push({ line, order, f: { ruleId, file: input.file, line, text: text.trim(), ...(token ? { token } : {}) } })
  }

  for (const [i, raw] of lines.entries()) {
    const line = stripLineComment(raw)
    const lineNo = i + 1
    const origin = raw

    // LINT-THEME-001 字面色值
    if (/#[0-9a-fA-F]{3,8}\b/.test(line) || /\b(?:rgba?|hsla?)\s*\(/.test(line))
      push('LINT-THEME-001', lineNo, 1, origin)

    // LINT-THEME-002 字体族字面量（判定集合封闭）
    const families: string[] = []
    const famDecl = line.match(/font-family\s*:\s*([^;}]+)/)
    if (famDecl) families.push(famDecl[1]!)
    const famJs = line.match(/fontFamily\s*[:=]\s*['"]([^'"]+)['"]/)
    if (famJs) families.push(famJs[1]!)
    const shorthand = line.match(/(?:^|[;{\s])font\s*:\s*([^;}]+)/)
    if (shorthand) families.push(shorthand[1]!)
    for (const decl of families) {
      const first = decl.split(',')[0]!.trim()
      // 声明值可能被内联样式字符串截断（font:14px sans-serif">x</div>'），
      // 只在「整体就是一个族名」的 token 里取，取不到就不判（宁可漏报也不误报）。
      const parts = first.split(/\s+/).map((p) => p.replace(/["']/g, ''))
      const family = [...parts].reverse().find((p) => /^[A-Za-z][A-Za-z-]*$/.test(p) && !/^\d/.test(p)) ?? ''
      if (!family) continue
      const generic = GENERIC_FAMILIES.includes(family)
      const allowedGeneric = generic && themeValues.includes(family)
      if (!allowedGeneric) push('LINT-THEME-002', lineNo, 2, origin, family)
    }

    // LINT-THEME-003 只扫 CSS 属性白名单内的数值字面量
    for (const prop of KEBAB_NUMERIC) {
      const re = new RegExp('(?:^|[;{\\s])' + prop + '\\s*:\\s*-?\\d')
      if (re.test(line)) {
        push('LINT-THEME-003', lineNo, 3, origin, prop)
        break
      }
    }
    for (const [camel, kebab] of Object.entries(CAMEL_NUMERIC)) {
      const re = new RegExp('\\b' + camel + '\\s*[:=]\\s*[\'"]?-?\\d')
      if (re.test(line)) {
        push('LINT-THEME-003', lineNo, 3, origin, kebab)
        break
      }
    }

    // LINT-THEME-004 读取未在 consumes 声明的 token
    const tokenReads = [
      ...Array.from(line.matchAll(/ctx\.(?:style|fill|stroke|text|color|font)\(\s*['"]([A-Za-z0-9_.-]+)['"]/g)),
      ...Array.from(line.matchAll(/ctx\.theme\[\s*['"]([A-Za-z0-9_.-]+)['"]\s*\]/g)),
      ...Array.from(line.matchAll(/ctx\.theme\.([A-Za-z0-9_]+)/g))
    ]
    for (const m of tokenReads) {
      const token = m[1] as string
      if (!declared.has(token)) push('LINT-THEME-004', lineNo, 4, origin, token)
    }

    // LINT-THEME-006 three 的 material/light/post 参数出现直接数值。
    // 色值由 LINT-THEME-001 拥有（同一条 hex 不重复记两次，否则同一缺陷要两个 waiver 才能登记）。
    for (const m of Array.from(line.matchAll(/ctx\.(?:material|light|post)\(([^)]*)\)/g))) {
      const bare = (m[1] as string).replace(/'[^']*'/g, '').replace(/"[^"]*"/g, '')
      if (/\d/.test(bare)) push('LINT-THEME-006', lineNo, 6, origin)
    }
  }

  // LINT-THEME-005 consumes 声明了主题里不存在的 token（文件级）
  for (const token of input.consumes) {
    if (!(token in themeTokens))
      found.push({
        line: 0,
        order: 5,
        f: { ruleId: 'LINT-THEME-005', file: input.file, line: 0, text: 'themeTokens.consumes', token }
      })
  }

  found.sort((a, b) => a.line - b.line || a.order - b.order)
  return found.map((x) => x.f)
}

export function lintThemeSources(input: LintThemeInput): LintThemeFinding[] {
  const out: LintThemeFinding[] = []
  for (const s of input.sources) out.push(...lintSource(s, input.themeTokens))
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

/** 登记例外（架构 7.10）：三要素齐全、主体 ≠ 审批方、未过期，才算「已登记」。 */
export function isRegisteredFinding(f: LintThemeFinding, waivers: RegisteredWaiver[], sdkVersion: string): boolean {
  return waivers.some(
    (w) =>
      w.ruleId === f.ruleId &&
      w.file === f.file &&
      w.line === f.line &&
      Boolean(w.subject && w.approver && w.expiresAtVersion) &&
      w.subject !== w.approver &&
      !semverLt(w.expiresAtVersion, sdkVersion)
  )
}
