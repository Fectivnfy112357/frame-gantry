/**
 * 「资产引用的静态可枚举性」。
 *
 * 运行期拼路径会让「声明的资产」与「实际取用的资产」无法对应：required 语义失效，
 * 预取也发不出来，而资产门禁只看声明、引用一致性只看产物里的字面量。
 *
 * 判据：资产取用入口（`*.asset(...)`）的参数必须是
 *  - 字符串字面量（单引号/双引号/不含 ${} 的模板串），或
 *  - 同一文件里字面量集合（string[] 或 {k: string}）的成员访问。
 * 拼接、模板串插值、裸变量一律阻断。
 *
 * 为什么只认「同一文件里的字面量集合」：跨文件/跨函数的集合要数据流分析，
 * 而这里要的是**静态可枚举**——枚举不出来的东西就不能当成「声明的资产」的证据。
 */
export type AssetRefReason = 'concatenation' | 'template' | 'variable' | 'member-of-nonliteral'

export interface AssetRefFinding {
  line: number
  arg: string
  reason: AssetRefReason
  text: string
}

interface ScanState {
  line: number
  lineComment: boolean
  blockComment: boolean
  quote: "'" | '"' | '`' | null
  escaped: boolean
}

/** 找出文件里「全部成员都是字符串字面量」的集合名。 */
export function literalCollectionNames(source: string): Set<string> {
  const names = new Set<string>()
  const decl = /(?:const|let|var)\s+([A-Za-z_$][A-Za-z0-9_$]*)\s*=\s*([[{])/g
  for (const m of source.matchAll(decl)) {
    const name = m[1] as string
    const openCh = m[2] as string
    const closeCh = openCh === '[' ? ']' : '}'
    const start = (m.index ?? 0) + m[0].length
    let depth = 1
    let i = start
    for (; i < source.length; i++) {
      const ch = source[i]
      if (ch === openCh) depth++
      else if (ch === closeCh) {
        depth--
        if (depth === 0) break
      }
    }
    if (depth !== 0) continue
    const body = source.slice(start, i)
    if (isLiteralCollectionBody(body, openCh === '[')) names.add(name)
  }
  return names
}

function isLiteralCollectionBody(body: string, isArray: boolean): boolean {
  const items: string[] = []
  let depth = 0
  let cur = ''
  let quote: string | null = null
  for (const ch of body) {
    if (quote) {
      cur += ch
      if (ch === quote) quote = null
      continue
    }
    if (ch === "'" || ch === '"') {
      quote = ch
      cur += ch
      continue
    }
    if ('([{'.includes(ch)) depth++
    else if (')]}'.includes(ch)) depth--
    if (ch === ',' && depth === 0) {
      items.push(cur)
      cur = ''
      continue
    }
    cur += ch
  }
  items.push(cur)
  const kept = items.map((s) => s.trim()).filter(Boolean)
  if (kept.length === 0) return false
  const STRING = /^(['"])(?:(?!\1).)*\1$/
  if (isArray) return kept.every((s) => STRING.test(s))
  return kept.every((s) => /^[A-Za-z_$][A-Za-z0-9_$]*\s*:\s*(['"])(?:(?!\1).)*\1$/.test(s))
}

/** 从 openParen 位置读出一对括号之间的原文（跳过字符串与嵌套括号）。 */
function readArgs(source: string, openParen: number): string {
  let depth = 0
  let quote: string | null = null
  let escaped = false
  for (let i = openParen; i < source.length; i++) {
    const ch = source[i] as string
    if (quote) {
      if (escaped) escaped = false
      else if (ch === '\\') escaped = true
      else if (ch === quote) quote = null
      continue
    }
    if (ch === "'" || ch === '"' || ch === '`') {
      quote = ch
      continue
    }
    if (ch === '(') depth++
    else if (ch === ')') {
      depth--
      if (depth === 0) return source.slice(openParen + 1, i)
    }
  }
  return source.slice(openParen + 1)
}

/** Read only an unambiguous regex operand, never a possible division that
 * can enclose a real asset() call. A slash inside a character class isn't the end. */
function regexEnd(source: string, start: number): number {
  let inClass = false
  for (let i = start + 1; i < source.length; i++) {
    const ch = source[i]!
    if (ch === '\r' || ch === '\n') break
    if (ch === '\\') {
      if (source[i + 1] === '\r' || source[i + 1] === '\n') break
      i++
    } else if (ch === '[') inClass = true
    else if (ch === ']') inClass = false
    else if (ch === '/' && !inClass) return i
  }
  return -1
}

const controlParens = new Set(['if', 'while', 'for', 'with', 'switch', 'catch'])
const beforeOperand = new Set(['return', 'throw', 'case', 'void', 'typeof', 'delete', 'yield', 'await', 'new'])

/**
 * 扫出 `*.asset(<arg>)` 里不可静态枚举的参数。返回空数组 = 全部可枚举。
 * 注释与字符串里的 `.asset(` 不会被当成调用（按状态机跳过）。
 */
export function scanAssetReferenceCalls(source: string): AssetRefFinding[] {
  const collections = literalCollectionNames(source)
  const out: AssetRefFinding[] = []
  const st: ScanState = { line: 1, lineComment: false, blockComment: false, quote: null, escaped: false }
  let operand = true
  let control = false
  let member = false
  const parens: boolean[] = []
  for (let i = 0; i < source.length; i++) {
    const ch = source[i] as string
    if (ch === '\n') {
      st.line++
      st.lineComment = false
      continue
    }
    if (st.lineComment) continue
    if (st.blockComment) {
      if (ch === '*' && source[i + 1] === '/') {
        st.blockComment = false
        i++
      }
      continue
    }
    if (st.quote) {
      if (st.escaped) st.escaped = false
      else if (ch === '\\') st.escaped = true
      else if (ch === st.quote) st.quote = null
      continue
    }
    if (ch === '/' && source[i + 1] === '/') {
      st.lineComment = true
      i++
      continue
    }
    if (ch === '/' && source[i + 1] === '*') {
      st.blockComment = true
      i++
      continue
    }
    if (/\s/.test(ch)) continue
    if (ch === "'" || ch === '"' || ch === '`') {
      st.quote = ch
      operand = control = member = false
      continue
    }
    if (ch === '/' && operand) {
      const end = regexEnd(source, i)
      if (end !== -1) {
        i = end
        operand = control = member = false
        continue
      }
    }
    const id = /^[A-Za-z_$][A-Za-z0-9_$]*/.exec(source.slice(i))?.[0]
    if (id) {
      i += id.length - 1
      control = !member && controlParens.has(id)
      operand = !member && beforeOperand.has(id)
      member = false
      continue
    }
    if (ch === '(') {
      parens.push(control)
      operand = true
    } else if (ch === ')') operand = parens.pop() ?? false
    else if ((ch === '+' || ch === '-') && source[i + 1] === ch) {
      // Prefix/postfix ++ and -- preserve whether a value is required.
      i++
    } else operand = '=,:;!?~&|%^*/<>{[+-'.includes(ch)
    control = false
    member = ch === '.'
    if (ch !== '.' || source.slice(i + 1, i + 6) !== 'asset') continue
    let j = i + 6
    while (j < source.length && /\s/.test(source[j] as string)) j++
    if (source[j] !== '(') continue
    const arg = readArgs(source, j).trim()
    const reason = classifyArg(arg, collections)
    if (!reason) continue
    const line = st.line + (source.slice(i, j).match(/\n/g)?.length ?? 0)
    out.push({ line, arg, reason, text: '.asset(' + arg.slice(0, 60) + ')' })
  }
  return out
}

function classifyArg(arg: string, collections: ReadonlySet<string>): AssetRefReason | null {
  if (!arg) return 'variable'
  if (/^(['"])(?:(?!\1)[\s\S])*\1$/.test(arg)) return null
  if (arg.startsWith('`')) return arg.includes('${') ? 'template' : null
  const member = /^([A-Za-z_$][A-Za-z0-9_$]*)(\s*\[[^\]]*\]|\.[A-Za-z_$][A-Za-z0-9_$]*)$/.exec(arg)
  if (member) return collections.has(member[1] as string) ? null : 'member-of-nonliteral'
  const concat = /['"]\s*\+|\+\s*['"]|\btemplate\b/.test(arg) || arg.includes('+')
  if (concat) return 'concatenation'
  return 'variable'
}
