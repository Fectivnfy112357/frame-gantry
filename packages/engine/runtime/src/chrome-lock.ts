// 捕获浏览器和宿主版本由 运行环境 核对，升级由 浏览器升级 检查。
export const LOCKED_VERSIONS = {
  chrome: '158.0.8127.88',
  hyperframes: '0.10.17',
  ffmpeg: '8.0.1',
  ffprobe: '8.0.1',
  three: '0.187.0',
  pixi: '7.4.3',
  pixiFilters: '5.3.0',
  gsap: '3.15.1',
  node: '26.8.1'
} as const

export const BROWSER_PATH_VARS = [
  'HYPERFRAMES_BROWSER_PATH',
  'PRODUCER_HEADLESS_SHELL_PATH',
  'PUPPETEER_EXECUTABLE_PATH'
] as const

export type BrowserPathVar = (typeof BROWSER_PATH_VARS)[number] | 'none'

/**三个路径变量，高优先级项胜出；其余两项必须显式清空，避免宿主静默替换。 */
export function resolveBrowserPath(env: Record<string, string | undefined>): {
  path: string | null
  varName: BrowserPathVar
  cleared: BrowserPathVar[]
} {
  const set = BROWSER_PATH_VARS.filter((v) => env[v])
  if (set.length === 0) return { path: null, varName: 'none', cleared: [] }
  const winner = set[0] as BrowserPathVar
  const cleared = set.slice(1)
  return { path: env[winner] ?? null, varName: winner, cleared }
}
