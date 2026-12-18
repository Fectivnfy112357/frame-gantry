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
import { SCENE_INPUT_BINDING, type SceneInputBinding } from './scene-input-binding.ts'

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

interface AssetCall {
  line: number
  arg: string
  from: number
}
function assetCalls(source: string): AssetCall[] {
  const out: AssetCall[] = []
  const st: ScanState = { line: 1, lineComment: false, blockComment: false, quote: null, escaped: false }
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
    if (ch === "'" || ch === '"' || ch === '`') {
      st.quote = ch
      continue
    }
    if (ch !== '.' || source.slice(i + 1, i + 6) !== 'asset') continue
    let j = i + 6
    while (j < source.length && /\s/.test(source[j] as string)) j++
    if (source[j] !== '(') continue
    const raw = readArgs(source, j)
    const from = j + 1 + (raw.length - raw.trimStart().length)
    const arg = raw.trim()
    const line = st.line + (source.slice(i, j).match(/\n/g)?.length ?? 0)
    out.push({ line, arg, from })
  }
  return out
}

type Token = { word: string; start: number; end: number; kind: 'id' | 'string' | 'template' | 'symbol' }
const identifier = /^[A-Za-z_$][A-Za-z0-9_$]*/
function bindingTokens(source: string): Token[] {
  const tokens: Token[] = []
  for (let i = 0; i < source.length;) {
    const ch = source[i]!
    const start = i
    if (/\s/.test(ch)) {
      i++
      continue
    }
    if (source.startsWith('//', i)) {
      const end = source.indexOf('\n', i)
      i = end < 0 ? source.length : end + 1
      continue
    }
    if (source.startsWith('/*', i)) {
      const end = source.indexOf('*/', i + 2)
      i = end < 0 ? source.length : end + 2
      continue
    }
    if (ch === "'" || ch === '"' || ch === '`') {
      i++
      while (i < source.length) {
        const value = source[i++]!
        if (value === '\\') i++
        else if (value === ch) break
      }
      tokens.push({ word: source.slice(start + 1, i - 1), start, end: i, kind: ch === '`' ? 'template' : 'string' })
      continue
    }
    const id = identifier.exec(source.slice(i))?.[0]
    if (id) {
      i += id.length
      tokens.push({ word: id, start, end: i, kind: 'id' })
      continue
    }
    tokens.push({ word: ch, start, end: ++i, kind: 'symbol' })
  }
  return tokens
}

function sceneImport(tokens: readonly Token[]) {
  let depth = 0
  const aliases = []
  for (const [i, token] of tokens.entries()) {
    if (token.kind === 'symbol' && token.word === '{') depth++
    if (token.kind === 'symbol' && token.word === '}') depth--
    if (
      depth === 0 &&
      token.kind === 'id' &&
      token.word === 'import' &&
      tokens[i + 1]?.kind === 'id' &&
      tokens[i + 2]?.word === 'from' &&
      tokens[i + 3]?.kind === 'string' &&
      tokens[i + 3]?.word === './' + SCENE_INPUT_BINDING
    )
      aliases.push(tokens[i + 1]!)
  }
  return aliases.length === 1 ? aliases[0] : undefined
}

/** The reserved component-local default import is the only additional
 * path form. Each alias token must be the import or a directly enumerated
 * lookup in asset(): no shadowing, writes, intermediate alias, or index value. */
export function readBoundSceneAssetCalls(source: string, binding: SceneInputBinding) {
  const tokens = bindingTokens(source)
  const alias = sceneImport(tokens)
  if (!alias) return null
  const uses = new Map<number, string>()
  const assetPath = new Map([
    [alias.word + '.scene', binding.scene],
    ...Object.entries(binding.models).map(([name, file]) => [alias.word + '.models.' + name, file] as const)
  ])
  const positions = new Set<number>([alias.start])
  const readMembers = new Set<string>()
  for (const call of assetCalls(source)) {
    const file = assetPath.get(call.arg)
    if (file !== undefined) {
      uses.set(call.from, file)
      positions.add(call.from)
      readMembers.add(call.arg)
    }
  }
  if (
    readMembers.size !== assetPath.size ||
    tokens.some(
      (token) =>
        (token.kind === 'id' && token.word === alias.word && !positions.has(token.start)) ||
        (token.kind === 'template' && token.word.includes(alias.word)) ||
        (token.kind === 'symbol' && token.word === '\\') ||
        (token.kind === 'id' && (token.word === 'eval' || token.word === 'Function'))
    )
  )
    return null
  return uses
}

/** Detect asset() inputs outside existing literals and the explicitly bound
 * component-local scene table. Source offsets keep each acceptance scoped. */
export function scanAssetReferenceCalls(source: string, binding?: SceneInputBinding): AssetRefFinding[] {
  const collections = literalCollectionNames(source)
  const alias = source.includes(SCENE_INPUT_BINDING) ? sceneImport(bindingTokens(source))?.word : undefined
  const bound = binding && alias && readBoundSceneAssetCalls(source, binding)
  return assetCalls(source).flatMap(({ line, arg, from }) => {
    const usesImportedAlias = alias && identifier.exec(arg)?.[0] === alias
    const reason =
      bound && bound.has(from) ? null : usesImportedAlias ? 'member-of-nonliteral' : classifyArg(arg, collections)
    return reason ? [{ line, arg, reason, text: '.asset(' + arg.slice(0, 60) + ')' }] : []
  })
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
