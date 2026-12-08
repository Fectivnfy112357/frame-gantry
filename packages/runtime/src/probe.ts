import puppeteer from 'puppeteer-core'
import type { ProbeReport } from '@render-sdk/schema'
import { detectChromeVersion, findCaptureBrowser } from './render-env.ts'
import { SWIFTSHADER_FLAGS, DISABLE_GPU_COMPOSITING } from './render-env.ts'

export interface ProbeOptions {
  indexHtml: string
  readinessTimeoutMs: number
  families: string[]
  browserPath?: string
  /** 测试/复现用：显式关闭 WebGL，用来证明 G11b 的 ENV-WEBGL-FAIL 真的会拦（GT-G11-07） */
  disableWebgl?: boolean
  /**
   * 工程是否含 three 组件。true 时 webglContextCreated 只认 **WebGL2**：
   * three 0.187 不回落 WebGL1（实测 --disable-webgl2 下 WebGLRenderer 直接抛
   * "Error creating WebGL context"，同页 renderCounts 为空），只认到 WebGL1 的读数会是假阳性。
   */
  requiresThree?: boolean
  /** 测试/复现用：只保留 WebGL1（--disable-webgl2），用来证明上述收紧真的生效（GT-G11-07b） */
  disableWebgl2?: boolean
}

/**
 * 探针段：一次浏览器访问，不渲帧（G8/G11b 的数据源）。
 * fonts 判据必须是 check() + FontFace.status：CSS Font Loading §2.2 规定加载失败也会把
 * FontFaceSet 切到 loaded，仅 document.fonts.ready 无法发现字体回退（SIL-05）。
 */
export async function probePage(opts: ProbeOptions): Promise<ProbeReport> {
  const executablePath =
    opts.browserPath ??
    findCaptureBrowser(process.env as Record<string, string | undefined>, process.env.HOME ?? '/root') ??
    '/usr/bin/google-chrome'
  const chromeVersion = detectChromeVersion(executablePath)
  const browser = await puppeteer.launch({
    executablePath,
    headless: 'shell',
    args: [
      ...SWIFTSHADER_FLAGS,
      DISABLE_GPU_COMPOSITING,
      '--no-sandbox',
      '--disable-dev-shm-usage',
      ...(opts.disableWebgl ? ['--disable-webgl', '--disable-webgl2', '--disable-3d-apis'] : []),
      ...(opts.disableWebgl2 ? ['--disable-webgl2'] : [])
    ]
  })
  try {
    const page = await browser.newPage()
    const url = 'file://' + opts.indexHtml
    await page.goto(url, { waitUntil: 'domcontentloaded', timeout: opts.readinessTimeoutMs }).catch(() => undefined)
    const result = await page.evaluate(
      async (families: string[], timeoutMs: number, needWebgl2: boolean) => {
        const out: Record<string, unknown> = {
          webglContextCreated: false,
          readyResolved: false,
          readyMs: -1,
          families: [],
          readyPromises: [],
          images: [],
          pending: []
        }
        try {
          // 一个 canvas 只能拿一种上下文，分开建。
          const gl2 = document.createElement('canvas').getContext('webgl2')
          const gl1 =
            document.createElement('canvas').getContext('webgl') ||
            document.createElement('canvas').getContext('experimental-webgl')
          // requiresThree 的工程只认 WebGL2（three 0.187 不回落）；其余工程保持「任一 WebGL 上下文」口径。
          out.webglContextCreated = needWebgl2 ? Boolean(gl2) : Boolean(gl2 || gl1)
        } catch {
          out.webglContextCreated = false
        }

        const t0 = Date.now()
        const withTimeout = (p: Promise<unknown>) =>
          Promise.race([p, new Promise((r) => setTimeout(() => r('__timeout__'), timeoutMs))])
        const readyResult = await withTimeout((document as unknown as { fonts: FontFaceSet }).fonts.ready)
        out.readyMs = Date.now() - t0
        out.readyResolved = readyResult !== '__timeout__'

        const fams: Array<{ family: string; status: string; checkOk: boolean }> = []
        const fontSet = document as unknown as { fonts: FontFaceSet & { load(f: string): Promise<unknown> } }
        const faceList = Array.from(fontSet.fonts as unknown as { [Symbol.iterator](): Iterator<unknown> }) as Array<{
          family?: string
          status?: string
        }>
        for (const f of families) {
          // check() 对「已声明但从未加载」的 FontFace 返回 false：先显式 load 再判，
          // 否则会把「字体健康但没被用过」误判成回退（SIL-05-d 的反向保护）。
          try {
            await fontSet.fonts.load('16px "' + f + '"')
          } catch {
            /* 加载失败就是我们要抓的回退 */
          }
          const face = faceList.find((x) => (x.family ?? '').replace(/["']/g, '') === f)
          fams.push({
            family: f,
            status: face ? String(face.status ?? 'unloaded') : 'unloaded',
            checkOk: (document as unknown as { fonts: FontFaceSet }).fonts.check('16px "' + f + '"')
          })
        }
        out.families = fams

        const readyPromises: Array<{ instancePath: string; resolved: boolean; ms: number }> = []
        const sdk = (window as unknown as { __renderSdk?: { instances?: Array<{ p: string }> } }).__renderSdk
        void sdk
        const winReady = (window as unknown as { __ready?: Promise<unknown> }).__ready
        if (winReady) {
          const t1 = Date.now()
          const r = await withTimeout(winReady)
          readyPromises.push({ instancePath: '/', resolved: r !== '__timeout__', ms: Date.now() - t1 })
        }
        out.readyPromises = readyPromises

        out.images = Array.from(document.querySelectorAll('img')).map((img) => ({
          src: img.currentSrc || img.src,
          naturalWidth: img.naturalWidth,
          naturalHeight: img.naturalHeight
        }))
        out.pending = performance
          .getEntriesByType('resource')
          .filter((e) => (e as PerformanceResourceTiming).responseEnd === 0)
          .map((e) => e.name)
        return out
      },
      opts.families,
      opts.readinessTimeoutMs,
      opts.requiresThree === true
    )

    const r = result as {
      webglContextCreated: boolean
      readyResolved: boolean
      readyMs: number
      families: Array<{ family: string; status: string; checkOk: boolean }>
      readyPromises: Array<{ instancePath: string; resolved: boolean; ms: number }>
      images: Array<{ src: string; naturalWidth: number; naturalHeight: number }>
      pending: string[]
    }

    return {
      capturedAt: new Date().toISOString(),
      chromeVersion,
      webglContextCreated: r.webglContextCreated,
      fonts: {
        readyResolved: r.readyResolved,
        readyMs: r.readyMs,
        families: r.families.map((f) => ({
          family: f.family,
          status: f.status as 'loaded' | 'error' | 'loading' | 'unloaded',
          checkOk: f.checkOk
        }))
      },
      readyPromises: r.readyPromises,
      images: r.images,
      pendingRequests: r.pending,
      timedOut: !r.readyResolved
    }
  } finally {
    await browser.close().catch(() => undefined)
  }
}
