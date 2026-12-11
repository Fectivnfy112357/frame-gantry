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

/**
 * LINT-THEME-007：直接构造三维材质（设计 §10.4）。
 *
 * 现有两层扫描漏掉这一类：十六进制数字色（0xff0000）不在 001 的色值正则里，
 * 构造函数参数不在 ctx.material/light/post 的受控入口匹配里。
 *
 * 三条边界（必须一起读）：
 *  - **封闭白名单**：只判外观参数 color/emissive/emissiveIntensity/intensity/
 *    roughness/metalness/opacity/transmission 的数值或十六进制色值。
 *    写成「参数含数值即阻断」会把所有自定义着色器拦死。
 *  - **着色器源码豁免**：ShaderMaterial / RawShaderMaterial 整段跳过（源码里必然全是数值）。
 *  - **几何尺寸豁免**：只扫材质构造与外观属性赋值，BoxGeometry(1,2,3) 不在判据内。
 *  - **跨行覆盖**：按括号配对取整段构造参数，逐行扫描只能抓到单行写法。
 *
 * 诚实边界：静态规则是补丁，不是保证；vendor 不在扫描范围（G29 只扫组件源码）。
 */
const APPEARANCE_KEYS = [
  'color',
  'emissive',
  'emissiveIntensity',
  'intensity',
  'roughness',
  'metalness',
  'opacity',
  'transmission'
]
const SHADER_MATERIALS = new Set(['ShaderMaterial', 'RawShaderMaterial'])
const LITERAL_VALUE = /^(?:-?\d|0x[0-9a-fA-F]|['"]#[0-9a-fA-F])/

function collectMaterialLiteralHits(source: string): Array<{ line: number; text: string }> {
  const hits: Array<{ line: number; text: string }> = []
  const lineAt = (index: number) => source.slice(0, index).split('\n').length
  const ctor = /\bnew\s+(?:THREE\.)?([A-Za-z_$][A-Za-z0-9_$]*Material)\s*\(/g
  for (const m of source.matchAll(ctor)) {
    const name = m[1] as string
    if (SHADER_MATERIALS.has(name)) continue
    const open = (m.index ?? 0) + m[0].length - 1
    let depth = 0
    let end = -1
    for (let i = open; i < source.length; i++) {
      const ch = source[i]
      if (ch === '(') depth++
      else if (ch === ')') {
        depth--
        if (depth === 0) {
          end = i
          break
        }
      }
    }
    if (end < 0) continue
    const args = source.slice(open + 1, end)
    let offending: string | null = null
    for (const key of APPEARANCE_KEYS) {
      const re = new RegExp('\\b' + key + '\\s*:\\s*(new\\s+(?:THREE\\.)?Color\\(\\s*)?([^,}\\n]+)', 'g')
      for (const km of args.matchAll(re)) {
        const value = (km[2] ?? '').trim()
        if (LITERAL_VALUE.test(value)) {
          offending = key + ': ' + value.slice(0, 24)
          break
        }
      }
      if (offending) break
    }
    if (offending) hits.push({ line: lineAt(m.index ?? 0), text: 'new ' + name + '({ ' + offending })
  }
  // 直接给外观属性赋值 / Color.set：同样是「绕过受控入口」
  const lines = source.split('\n')
  for (const [i, line] of lines.entries()) {
    const stripped = stripLineComment(line)
    if (/\bnew\s+(?:THREE\.)?(?:Shader|RawShader)Material/.test(stripped)) continue
    if (/\.(?:roughness|metalness|opacity|emissiveIntensity|transmission|intensity)\s*=\s*-?\d/.test(stripped))
      hits.push({ line: i + 1, text: 'appearance assignment: ' + stripped.trim().slice(0, 48) })
    else if (
      /\.(?:color|emissive)\.set\(\s*(?:0x[0-9a-fA-F]|#[0-9a-fA-F]|-?\d)/.test(stripped) ||
      /\bnew\s+(?:THREE\.)?Color\(\s*(?:0x[0-9a-fA-F]|#[0-9a-fA-F]|-?\d)/.test(stripped)
    )
      hits.push({ line: i + 1, text: 'direct colour: ' + stripped.trim().slice(0, 48) })
  }
  return hits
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

  // LINT-THEME-007：直接构造三维材质（跨行构造按整段参数判，不是逐行）
  for (const hit of collectMaterialLiteralHits(input.source)) {
    found.push({
      line: hit.line,
      order: 7,
      f: { ruleId: 'LINT-THEME-007', file: input.file, line: hit.line, text: hit.text }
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

/** M10 advisory: only a full-composition gradient and fill in the drawAt body are reported. */
export function scanPerFrameFullScreenGradient(file: string, source: string) {
  const drawAt = /\bdrawAt\s*\([^)]*\)\s*\{/g.exec(source)
  if (!drawAt) return []
  const open = (drawAt.index ?? 0) + drawAt[0].length - 1
  let depth = 0
  let quote = ''
  let lineComment = false
  let blockComment = false
  let bodyEnd = -1
  for (let i = open; i < source.length; i++) {
    const ch = source[i] as string
    const next = source[i + 1] ?? ''
    if (lineComment) {
      if (ch === '\n') lineComment = false
      continue
    }
    if (blockComment) {
      if (ch === '*' && next === '/') {
        blockComment = false
        i++
      }
      continue
    }
    if (quote) {
      if (ch === '\\') {
        i++
        continue
      }
      if (ch === quote) quote = ''
      continue
    }
    if (ch === '/' && next === '/') {
      lineComment = true
      i++
      continue
    }
    if (ch === '/' && next === '*') {
      blockComment = true
      i++
      continue
    }
    if (ch === "'" || ch === '"' || ch.charCodeAt(0) === 96) {
      quote = ch
      continue
    }
    if (ch === '{') depth++
    if (ch === '}' && --depth === 0) {
      bodyEnd = i
      break
    }
  }
  if (bodyEnd < 0) return []
  const body = source.slice(open + 1, bodyEnd)
  const hasGradient = /createLinearGradient\s*\(/.test(body)
  const hasFullCanvasFill = /\bfillRect\s*\(\s*0\s*,\s*0\s*,\s*(?:canvas\.)?width\s*,\s*(?:canvas\.)?height\s*\)/.test(
    body
  )
  if (!hasGradient || !hasFullCanvasFill) return []
  const line = source.slice(0, drawAt.index).split('\n').length
  return [
    {
      severity: 'warning' as const,
      rule: 'M10/FULLSCREEN-PERFRAME-GRADIENT',
      file,
      line,
      message: 'drawAt rebuilds a full-composition canvas gradient on every frame; review the unbudgeted fill cost'
    }
  ]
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
