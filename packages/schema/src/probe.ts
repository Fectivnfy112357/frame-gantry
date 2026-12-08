export interface FontFamilyProbe {
  family: string
  status: 'loaded' | 'error' | 'loading' | 'unloaded'
  /** document.fonts.check('16px "<family>"')；false 即「该族实际发生回退」 */
  checkOk: boolean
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
  readyPromises: Array<{ instancePath: string; resolved: boolean; ms: number }>
  images: Array<{ src: string; naturalWidth: number; naturalHeight: number }>
  pendingRequests: string[]
  timedOut: boolean
}
