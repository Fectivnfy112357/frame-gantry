import { Browser, computeExecutablePath, detectBrowserPlatform } from '@puppeteer/browsers'
import { homedir } from 'node:os'
import { logRecords } from './log-records.ts'
import { execFileSync } from 'node:child_process'
import { existsSync, readdirSync } from 'node:fs'
import { join, resolve } from 'node:path'
import type { RenderEnv } from '@framegantry/schema'
import { LOCKED_VERSIONS, resolveBrowserPath } from './chrome-lock.ts'
import type { BrowserPathVar } from './chrome-lock.ts'
import { classifyCaptureMode } from './argv.ts'

// 与锁定的 HyperFrames 硬件模式一致，实际设备仍按浏览器日志核验。
export function graphicsFlags(platform: NodeJS.Platform) {
  const angle = platform === 'win32' ? 'd3d11' : platform === 'darwin' ? 'metal' : 'gl-egl'
  return ['--use-gl=angle', '--use-angle=' + angle] as const
}
export const EXPECTED_GL_FLAGS = graphicsFlags(process.platform)

export interface GraphicsObservation {
  instance: string
  renderer: string
  vendor: string
  version: string
}

export function graphicsObservations(log: string, path = '<graphics>'): GraphicsObservation[] {
  const rows: GraphicsObservation[] = []
  logRecords(log, /^\[Browser(?::INFO)?\] __renderSdk:graphics /, path, (o) => {
    if (![o.instance, o.renderer, o.vendor, o.version].every((v) => typeof v === 'string')) return false
    rows.push(o as unknown as GraphicsObservation)
    return true
  })
  return rows
}

export function graphicsIssue(
  env: Pick<RenderEnv, 'gpuModeObserved' | 'chromeFlagsBackend'>,
  observations: GraphicsObservation[],
  requireContext: boolean
) {
  if (
    env.gpuModeObserved === 'software' ||
    env.chromeFlagsBackend.some((s) => s.includes('swiftshader')) ||
    observations.some((o) =>
      /swiftshader|llvmpipe|softpipe|software rasterizer|microsoft basic render/i.test(o.renderer)
    )
  )
    return 'software'
  if (new Set(observations.map((o) => o.renderer)).size > 1) return 'device-conflict'
  if (!requireContext && !observations.length) return null
  if (
    env.gpuModeObserved !== 'hardware' ||
    !observations.length ||
    observations.some(
      (o) => !o.vendor || !o.version || !o.renderer.trim() || /^(angle|webgl|unknown)$/i.test(o.renderer.trim())
    )
  )
    return 'unobserved'
  return null
}

export const CAPTURE_BROWSER = {
  version: LOCKED_VERSIONS.chrome,
  glob: '~/.cache/hyperframes/chrome/chrome-headless-shell/*/chrome-headless-shell-*/chrome-headless-shell*'
} as const

export function findCaptureBrowser(
  env: Record<string, string | undefined>,
  home = homedir(),
  platform = detectBrowserPlatform()
): string | null {
  const override = resolveBrowserPath(env).path
  if (override) return resolve(override)
  const cacheDir = join(home, '.cache/hyperframes/chrome')
  const browser = Browser.CHROMEHEADLESSSHELL
  const base = join(cacheDir, browser)
  if (!platform || !existsSync(base)) return null
  const prefix = platform + '-'
  const builds = readdirSync(base)
    .filter((name) => name.startsWith(prefix))
    .map((name) => name.slice(prefix.length))
  // 保留其他版本供环境检查报告版本漂移。
  for (const buildId of new Set([CAPTURE_BROWSER.version, ...builds])) {
    if (!/^\d+\.\d+\.\d+\.\d+$/.test(buildId)) continue
    const bin = computeExecutablePath({ browser, cacheDir, platform, buildId })
    if (existsSync(bin)) return bin
  }
  return null
}

export function detectChromeVersion(browserPath: string | null): string {
  if (!browserPath) return 'unknown'
  const out = execFileSync(browserPath, ['--version'], { encoding: 'utf8' })
  const version = out.match(/(\d+\.\d+\.\d+\.\d+)/)?.[1]
  if (!version) throw new Error('E_BROWSER_VERSION: ' + browserPath)
  return version
}

export interface BrowserLaunchObservation {
  /** HeadlessChrome/<version>，即真正参与出片的浏览器 */
  version: string | null
  captureMode: 'beginframe' | 'screenshot' | null
  /** gl= 行里出现的后端 flags（真实观测，不是 argv 复述） */
  glFlags: string[]
}

/**
 * 解析宿主启动行：
 *   [BrowserManager] Browser launched (HeadlessChrome/158.0.8127.88, screenshot, gl=--use-gl=angle --use-angle=gl-egl, ...)
 * 这是「哪个浏览器出片 / 哪套 GL 后端 / 什么捕获模式」的唯一实测通道。
 */
export function parseBrowserLaunch(logText: string): BrowserLaunchObservation {
  const line = logText.split('\n').find((l) => l.includes('Browser launched'))
  if (!line) return { version: null, captureMode: null, glFlags: [] }
  const version = line.match(/HeadlessChrome\/([0-9.]+)/)?.[1] ?? null
  const captureMode = /,\s*(screenshot|beginframe)\s*,/.exec(line)?.[1] as 'beginframe' | 'screenshot' | undefined
  const glPart = line.match(/gl=([^,)]+)/)?.[1] ?? ''
  const glFlags = glPart
    .trim()
    .split(/\s+/)
    .filter((f) => f.startsWith('--'))
  return { version, captureMode: captureMode ?? null, glFlags }
}

export interface CollectEnvInput {
  argv: readonly string[]
  /** 宿主 trace 自报的 GPU 模式；缺失即无法观测（不得用 argv 冒充实测） */
  browserPathVar: BrowserPathVar
  browserPath: string
  workers: number
  observedWorkerCount?: number
  observedGpuMode?: string
  launch?: BrowserLaunchObservation
  hostFramesVersion: string
  requiresWebGpu?: boolean
}

/**
 * RenderEnv 采集与参数分类（架构 8.5 规则 2：hostDerived 只记录不比较）。
 * 注意 fixedHostFlags 在 hyperframes 0.10.17 下没有观测通道 → 记空数组并在 运行环境 中不参与判定
 * （登记为文档缺口，见最终回复）。
 */
export function collectRenderEnv(i: CollectEnvInput): RenderEnv {
  const chromeVersion = i.launch?.version ?? 'unknown'
  const captureModeRequested = classifyCaptureMode(i.argv.map(String))
  const forced = i.observedGpuMode === 'software' || i.launch?.glFlags.some((x) => x.includes('swiftshader'))
  if (!forced && i.observedGpuMode !== 'hardware' && !i.argv.includes('--browser-gpu'))
    throw new Error('E_CAPTURE_GPU_ARGUMENTS: explicit target missing')
  return {
    chromeVersion,
    // 只认真实观测到的 gl= flags；没有观测就留空，由 运行环境 判 needs-evidence
    chromeFlagsBackend: i.launch?.glFlags ?? [],
    flagsSource: (i.launch?.glFlags?.length ?? 0) > 0 ? 'host-log' : 'none',
    gpuModeObserved: i.observedGpuMode ?? 'unknown',
    hostDerivedFlags: [],
    fixedHostFlags: [],
    captureModeRequested,
    captureModeActual: i.launch?.captureMode ?? 'unknown',
    browserPathVar: i.browserPathVar,
    browserPath: i.launch?.version && i.browserPath ? i.browserPath : 'unknown',
    workers: i.observedWorkerCount ?? i.workers,
    rasterBackend: forced ? 'chrome-swiftshader' : i.observedGpuMode === 'hardware' ? 'chrome-gpu' : 'unknown',
    hostFramesVersion: i.hostFramesVersion
  }
}

export function resolveBrowserExecutable(env: Record<string, string | undefined>): {
  path: string
  varName: BrowserPathVar
} {
  const { varName } = resolveBrowserPath(env)
  return { path: findCaptureBrowser(env, env.HOME ?? env.USERPROFILE) ?? '', varName }
}

export const HF_EXPECTED_VERSION = LOCKED_VERSIONS.hyperframes
