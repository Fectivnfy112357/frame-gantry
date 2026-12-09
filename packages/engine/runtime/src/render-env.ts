import { execFileSync } from 'node:child_process'
import { existsSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import type { RenderEnv } from '@framegantry/schema'
import { LOCKED_VERSIONS, BROWSER_PATH_VARS } from './chrome-lock.ts'
import type { BrowserPathVar } from './chrome-lock.ts'
import { classifyCaptureMode } from './argv.ts'

/** §4.3 G11b 的三分支期望集（源码核实：getBrowserGpuArgs('software') 与 'auto' 返回相同三项；
 *  --disable-gpu-compositing 只在 software && !softwareWebGpu 时追加）。 */
/** SwiftShader 三项（argv/宿主注入用）。 */
export const SWIFTSHADER_FLAGS = ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] as const

/**
 * 宿主启动日志 gl= 行里会出现的 GL 后端选择（只有这两项）。
 * G11b 用它作为**唯一期望集**，与日志实测值比对 —— 不再与 argv 互相印证。
 */
export const EXPECTED_GL_FLAGS = ['--use-gl=angle', '--use-angle=swiftshader'] as const
export const DISABLE_GPU_COMPOSITING = '--disable-gpu-compositing'

/** 〔实测 2026-12-08〕hyperframes 0.10.17 用自带 chrome-headless-shell 抓像素；
 *  /usr/bin/google-chrome 是系统 Chrome。这两个版本不同，可复现口径必须锁「捕获浏览器」。 */
export const CAPTURE_BROWSER = {
  version: '158.0.8127.88',
  glob: '~/.cache/hyperframes/chrome/chrome-headless-shell/*/chrome-headless-shell-linux64/chrome-headless-shell'
} as const

export function findCaptureBrowser(env: Record<string, string | undefined>, home: string): string | null {
  const override = env.HYPERFRAMES_BROWSER_PATH
  if (override) return override
  try {
    const base = join(home, '.cache/hyperframes/chrome/chrome-headless-shell')
    if (!existsSync(base)) return null
    for (const dir of readdirSync(base)) {
      const bin = join(base, dir, 'chrome-headless-shell-linux64/chrome-headless-shell')
      if (existsSync(bin)) return bin
    }
  } catch {
    /* ignore */
  }
  return null
}

const chromeVersionCache = new Map<string, string>()

export function detectChromeVersion(browserPath: string | null): string {
  // 返回被探测二进制的真实版本；G11b 用它比对 CAPTURE_BROWSER.version
  // 缓存按路径分键：不同调用方传不同路径时不能互相污染（否则指纹随调用顺序变）
  const cacheKey = browserPath ?? '<default>'
  const hit = chromeVersionCache.get(cacheKey)
  if (hit) return hit
  const candidates = [browserPath, '/usr/bin/google-chrome', '/usr/bin/chromium', '/usr/bin/chromium-browser'].filter(
    Boolean
  ) as string[]
  for (const c of candidates) {
    try {
      const out = execFileSync(c, ['--version'], { encoding: 'utf8' })
      const m = out.match(/(\d+\.\d+\.\d+\.\d+)/)
      if (m) {
        chromeVersionCache.set(cacheKey, m[1] as string)
        return m[1] as string
      }
    } catch {
      /* 下一个候选 */
    }
  }
  return 'unknown'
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
 *   [BrowserManager] Browser launched (HeadlessChrome/158.0.8127.88, screenshot, gl=--use-gl=angle --use-angle=swiftshader, ...)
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
 * 注意 fixedHostFlags 在 hyperframes 0.10.17 下没有观测通道 → 记空数组并在 G11b 中不参与判定
 * （登记为文档缺口，见最终回复）。
 */
export function collectRenderEnv(i: CollectEnvInput): RenderEnv {
  // 兜底也不能退回系统 Chrome：优先日志实测 → 再探磁盘上的 capture browser → 最后 unknown
  const captureFallback = findCaptureBrowser(
    process.env as Record<string, string | undefined>,
    process.env.HOME ?? '/root'
  )
  // 基线写法是 (i.launch?.version ?? null) ?? 兜底；去掉多余的 ?? null 后语义不变（undefined 与 null 都落到兜底），
  // 但必须显式去掉，否则 tsc 的 TS2871「表达式恒为空」会判失败。
  const chromeVersion = i.launch?.version ?? (captureFallback ? detectChromeVersion(captureFallback) : 'unknown')
  const captureModeRequested = classifyCaptureMode(i.argv.map(String))
  const forced = i.argv.includes('--no-browser-gpu')
  return {
    chromeVersion: i.launch?.version ?? chromeVersion,
    // 只有宿主自报 software 时才认定三项 SwiftShader flag 生效；--disable-gpu-compositing 是
    // 我们自己传的（B 类），随 argv 记录。未观测到模式 → 留空，由 G11b 判 needs-evidence。
    // 只认真实观测到的 gl= flags；没有观测就留空，由 G11b 判 needs-evidence
    chromeFlagsBackend: i.launch?.glFlags ?? [],
    flagsSource: (i.launch?.glFlags?.length ?? 0) > 0 ? 'host-log' : 'none',
    gpuModeObserved: i.observedGpuMode ?? 'unknown',
    hostDerivedFlags: [],
    fixedHostFlags: [],
    captureModeRequested,
    captureModeActual: i.launch?.captureMode ?? 'unknown',
    browserPathVar: i.browserPathVar,
    browserPath: captureFallback ?? i.browserPath,
    workers: i.observedWorkerCount ?? i.workers,
    rasterBackend: forced ? 'chrome-swiftshader' : 'chrome-gpu',
    hostFramesVersion: i.hostFramesVersion
  }
}

export function resolveBrowserExecutable(env: Record<string, string | undefined>): {
  path: string
  varName: BrowserPathVar
} {
  for (const v of BROWSER_PATH_VARS) if (env[v]) return { path: env[v] as string, varName: v }
  return { path: '/usr/bin/google-chrome', varName: 'none' }
}

export const HF_EXPECTED_VERSION = LOCKED_VERSIONS.hyperframes
