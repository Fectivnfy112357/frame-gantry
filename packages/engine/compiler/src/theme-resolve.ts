import type { Theme, ThemeOverrides, ResolvedTheme } from '@framegantry/schema'

export type ThemeResolveCode = 'UNRESOLVED' | 'CYCLE' | 'OVERRIDE_NEW_TOKEN' | 'TYPE_MISMATCH'

export class ThemeResolveError extends Error {
  code: ThemeResolveCode
  token: string
  chain: string[]
  constructor(code: ThemeResolveCode, token: string, chain: string[]) {
    super(code + ': ' + token + ' (' + chain.join(' -> ') + ')')
    this.name = 'ThemeResolveError'
    this.code = code
    this.token = token
    this.chain = chain
  }
}

/**
 * token 求值：semantic 可以引用 primitive 或其它 semantic（别名），带循环检测。
 * G3a 会独立再调一次（输入只取 theme + overrides），与 artifact.themeResolved 比对。
 */
export function resolveTheme(theme: Theme, overrides?: ThemeOverrides): ResolvedTheme {
  const tokens: Record<string, string> = {}
  const chains: Record<string, string[]> = {}
  const all: Record<string, string> = { ...theme.primitives, ...theme.semantic }

  for (const key of Object.keys(overrides ?? {})) {
    if (!(key in theme.semantic)) throw new ThemeResolveError('OVERRIDE_NEW_TOKEN', key, [key])
  }

  const resolveToken = (name: string, chain: string[]): string => {
    if (name in tokens) return tokens[name] as string
    if (chain.includes(name)) throw new ThemeResolveError('CYCLE', name, [...chain, name])
    if (chain.length >= 32) throw new ThemeResolveError('CYCLE', name, [...chain, name])
    const override = overrides?.[name]
    if (override !== undefined) {
      const value = typeof override === 'string' ? override : override.value
      tokens[name] = value
      chains[name] = [...chain, name]
      return value
    }
    const raw = all[name]
    if (raw === undefined) throw new ThemeResolveError('UNRESOLVED', name, [...chain, name])
    // 引用形式：{token.xxx} 或 @token.xxx
    const ref = raw.match(/^\{([A-Za-z0-9_.-]+)\}$/) ?? raw.match(/^@([A-Za-z0-9_.-]+)$/)
    if (ref) {
      const value = resolveToken(ref[1] as string, [...chain, name])
      tokens[name] = value
      chains[name] = [...chain, name]
      return value
    }
    tokens[name] = raw
    chains[name] = [...chain, name]
    return raw
  }

  for (const name of Object.keys(all)) resolveToken(name, [])
  return { id: theme.id, tokens, chains }
}
