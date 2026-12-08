import { RefuseError } from '@render-sdk/schema/internal/errors'

// §3.7 LOCKED_VERSIONS〔实测 2026-12-08〕：可复现口径锁的是**捕获浏览器**，
// 即 hyperframes 自带的 chrome-headless-shell 158.0.8127.88（见 render-env.ts 的 CAPTURE_BROWSER）。
// 本机 /usr/bin/google-chrome 是系统 Chrome 152，两者不同；此前这里误锁了系统 Chrome（reviewer P3-4）。
// 升级唯一合法路径仍是走 G28 流程（候选版本探针 + 回归报告），不得就地改数字。
export const LOCKED_VERSIONS = {
  chrome: '158.0.8127.88',
  hyperframes: '0.10.17',
  ffmpeg: '8.0.1',
  ffprobe: '8.0.1',
  three: '0.187.0',
  pixi: '8.23.0',
  gsap: '3.15.1',
  node: '26.8.1',
} as const

export const BROWSER_PATH_VARS = [
  'HYPERFRAMES_BROWSER_PATH',
  'PRODUCER_HEADLESS_SHELL_PATH',
  'PUPPETEER_EXECUTABLE_PATH',
] as const

export type BrowserPathVar = (typeof BROWSER_PATH_VARS)[number] | 'none'

/** §3.7：三个路径变量，高优先级项胜出；其余两项必须显式清空，避免宿主静默替换。 */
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

export function refuseIfUnsupportedBackend(id: string): never {
  throw new RefuseError('BACKEND-NOT-IN-V1', {
    what: 'render backend ' + id,
    why: 'v1 only commits to chrome-swiftshader / chrome-gpu; node-skia is an interface stub (D2 未裁)',
    alternatives: ['use --backend chrome-swiftshader', 'use --backend chrome-gpu with --allow-env-drift'],
  })
}
