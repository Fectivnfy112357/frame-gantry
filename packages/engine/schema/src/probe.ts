export interface FontFamilyProbe {
  family: string
  status: 'loaded' | 'error' | 'loading' | 'unloaded'
  /** document.fonts.check('16px "<family>"')；false 即「该族实际发生回退」 */
  checkOk: boolean
  loadError?: string
}

export interface ProbeReport {
  capturedAt: string
  chromeVersion: string
  webglContextCreated: boolean
  fonts: {
    readyResolved: boolean
    readyMs: number
    families: FontFamilyProbe[]
  }
  /** error：__ready 被拒绝时的原因（mount 失败或 required 资产加载失败），缺失表示没有失败 */
  readyPromises: Array<{ instancePath: string; resolved: boolean; ms: number; error?: string }>
  images: Array<{ src: string; naturalWidth: number; naturalHeight: number }>
  pendingRequests: string[]
  timedOut: boolean
}

/**
 * 浏览器升级 候选版本报告（架构 7.7）。触发条件是「要改锁定版本」这件事：
 * 必须先在候选浏览器上拿到 WebGL context 创建成功的硬证据，再改 LOCKED_VERSIONS。
 */
export interface CandidateProbeReport {
  candidateVersion: string
  capturedAt: string
  /** 探针实测的二进制版本（必须等于 candidateVersion，否则说明跑的不是候选版本） */
  chromeVersion: string
  /** 探针是否真的跑起来了；false 时 webglContextCreated 不构成证据（不得当 false 判） */
  probeAvailable: boolean
  webglContextCreated: boolean
  /** 候选版本上一次真实渲染观测到的后端 flags（运行环境 子集判据）；未渲染则为空 */
  chromeFlagsBackend: string[]
  gpuModeObserved: string
  graphics: Array<{ instance: string; renderer: string; vendor: string; version: string }>
  flagsSource: 'host-log' | 'none'
  captureModeActual: 'beginframe' | 'screenshot' | 'unknown'
  timeline: 'browser-supported' | 'chrome-too-old'
  /** 探针原始报告；probeAvailable=false 时缺省 */
  probe?: ProbeReport
}
