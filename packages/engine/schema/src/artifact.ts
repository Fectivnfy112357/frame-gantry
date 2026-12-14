import type { ResolvedTheme } from './theme.ts'

/** 私有 brand：调用者无法构造 BuildArtifact（架构 11.2）。 */
export const artifactBrand: unique symbol = Symbol.for('framegantry.BuildArtifact')

export interface StructureFacts {
  compositionRootCount: number
  compositionId: string
  hasTimeline: boolean
  hasNoTimelineFlag: boolean
  mediaIds: string[]
  dataWidth: number
  dataHeight: number
  dataFps: number
  dataDuration: number
  timelineRegistryShape: 'object' | 'array' | 'absent'
}

export interface InjectedResource {
  kind: 'script' | 'style' | 'preload' | 'img' | 'font' | 'media'
  url: string
  componentId: string | null
}

export interface LintFinding {
  severity: 'error' | 'warning' | 'info'
  rule: string
  file: string
  line: number
  message: string
}

export interface ComponentClosureEntry {
  id: string
  version: string
  moduleDigest: string
  bundleFile: string
}

export interface AssetFile {
  logicalPath: string
  diskPath: string
  sha256: string
  bytes: number
}

export interface BuildArtifact {
  readonly [artifactBrand]: true
  planDigest: string
  workDir: string
  entry: string
  structureFacts: StructureFacts
  injectedResources: InjectedResource[]
  lintFindings: LintFinding[]
  themeResolved: ResolvedTheme
  componentClosure: ComponentClosureEntry[]
  assetFiles: AssetFile[]
  hostHtmlDigest: string
}

export interface FrameSet {
  dir: string
  count: number
  sizes: Array<{ frame: number; width: number; height: number }>
  naming: { pattern: 'frame_%06d.png'; first: number; last: number; gaps: number[] }
  /** sha256(PNG 文件字节)：文件逐位比较的依据（H2 承诺无损 PNG 逐位） */
  frameFileSha256?: string[]
  /** sha256(解码后 RGBA)：画面连续性 死帧判定的唯一依据 */
  framePixelSha256?: string[]
}

export interface RenderEnv {
  chromeVersion: string
  chromeFlagsBackend: string[]
  hostDerivedFlags: string[]
  fixedHostFlags: string[]
  captureModeRequested: 'beginframe' | 'screenshot'
  /** 来自宿主日志的观测值；观测缺失时为 'unknown'，由 运行环境 判 needs-evidence */
  captureModeActual: 'beginframe' | 'screenshot' | 'unknown'
  /** 后端 flags 的观测来源：宿主启动日志的 gl= 行，缺失即 'none' */
  flagsSource: 'host-log' | 'none'
  /** 宿主 trace 自报的 GPU 模式（software/auto/hardware）；缺失即 'unknown' */
  gpuModeObserved: string
  browserPathVar: 'HYPERFRAMES_BROWSER_PATH' | 'PRODUCER_HEADLESS_SHELL_PATH' | 'PUPPETEER_EXECUTABLE_PATH' | 'none'
  browserPath: string
  workers: number
  rasterBackend: 'chrome-swiftshader' | 'chrome-gpu' | 'node-skia' | 'unknown'
  renderer?: string
  hostFramesVersion: string
  ffmpegVersion?: string
  ffprobeVersion?: string
}

export interface TimingObserved {
  source: 'mtime'
  granularityNs: number
  intervalsMs: number[]
  maxGapMs: number
  totalMs: number
}

export interface TimingReported {
  source: 'hyperframes-meta'
  framesCompleted: number[]
  elapsedMs: number
}

export interface MediaProbe {
  format: { durationSec: number; formatName: string }
  streams: Array<{
    index: number
    codecType: 'video' | 'audio'
    codecName: string
    width?: number
    height?: number
    avgFrameRate?: string
    nbFrames?: number
    pixFmt?: string
    colorPrimaries?: string
    colorTransfer?: string
    colorSpace?: string
    sampleRate?: number
    channels?: number
  }>
}

export interface AudioMeasurement {
  source: 'decoded-final'
  integratedLufs: number
  truePeakDbtp: number
  silenceRatio: number
  silentRuns: Array<{ startSec: number; endSec: number }>
  sampleRate: number
  channels: number
  durationSec: number
}

export interface RequestRecord {
  method: string
  path: string
  status: number
  count: number
  origin: 'server-log' | 'page-observer'
}

export interface LogPatternHit {
  pattern: string
  line: number
  text: string
  exempted: boolean
}

export interface OutputArtifact {
  frames?: FrameSet
  renderEnv: RenderEnv
  renderLog: { path: string; patterns: LogPatternHit[] }
  requests: RequestRecord[]
  media?: { path: string; probe: MediaProbe; audio: AudioMeasurement }
  timingObserved?: TimingObserved
  timingReported?: TimingReported
}
