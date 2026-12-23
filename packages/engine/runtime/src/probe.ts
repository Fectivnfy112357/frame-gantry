import puppeteer from 'puppeteer-core'
import { createServer } from 'node:http'
import { readFileSync, statSync } from 'node:fs'
import { basename, dirname, join, normalize, resolve } from 'node:path'
import { digestOf, type BuildArtifact, type ProbeReport, type RenderPlan } from '@framegantry/schema'
import type { ResultRef, ScreenProjection } from '@framegantry/schema/internal/results'
import { detectChromeVersion, findCaptureBrowser } from './render-env.ts'
import { EXPECTED_GL_FLAGS } from './render-env.ts'
import { admitCapture } from './credential.ts'
import { readContactAudioEvidence } from './contact-audio.ts'

export interface ProbeOptions {
  indexHtml: string
  readinessTimeoutMs: number
  families: string[]
  browserPath?: string
  /** 测试/复现用：显式关闭 WebGL，用来证明 运行环境 的 ENV-WEBGL-FAIL 真的会拦（GT-G11-07） */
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

const MIME: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.svg': 'image/svg+xml',
  '.glb': 'model/gltf-binary',
  '.gltf': 'model/gltf+json',
  '.bin': 'application/octet-stream',
  '.hdr': 'image/vnd.radiance',
  '.exr': 'image/x-exr',
  '.woff2': 'font/woff2',
  '.woff': 'font/woff',
  '.ttf': 'font/ttf',
  '.mp3': 'audio/mpeg',
  '.wav': 'audio/wav',
  '.mp4': 'video/mp4'
}

/**
 * 探针段的传输方式必须与渲染段一致。
 *
 * 实测 2026-12-09：渲染段（hyperframes）经本地 HTTP 提供页面，模型/贴图/HDR 能加载；
 * 探针段原先是 file://，three 的加载器走 fetch，file:// 下直接被拦（Failed to fetch），
 * 于是「同一份工程，渲染段有货、探针段就绪失败」——判据在两种传输下结论不同。
 * 这里把探针段也改成同一种传输（本地静态服务），不去改判据、也不把「未观测」写成通过。
 */
export async function serveWorkDir(root: string, probe?: string): Promise<{ url: string; close(): Promise<void> }> {
  const absRoot = resolve(root)
  const server = createServer((req, res) => {
    const rawPath = decodeURIComponent((req.url ?? '/').split('?')[0] ?? '/')
    const target = resolve(join(absRoot, normalize(rawPath)))
    if (!target.startsWith(absRoot)) {
      res.writeHead(403)
      res.end('forbidden')
      return
    }
    try {
      const stat = statSync(target)
      if (!stat.isFile()) throw new Error('not a file')
      const ext = target.slice(target.lastIndexOf('.')).toLowerCase()
      const source = readFileSync(target)
      const body =
        probe && target === resolve(probe)
          ? Buffer.from(source.toString().replace('/*FG_CAPTURE_SESSION*/{"mode":"preview"}', '{"mode":"probe"}'))
          : source
      res.writeHead(200, {
        'content-type': MIME[ext] ?? 'application/octet-stream',
        'content-length': body.length
      })
      res.end(body)
    } catch {
      res.writeHead(404)
      res.end('not found')
    }
  })
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done))
  const addr = server.address()
  const port = typeof addr === 'object' && addr ? addr.port : 0
  return {
    url: 'http://127.0.0.1:' + port,
    close: () => new Promise<void>((done) => server.close(() => done()))
  }
}

/**
 * 探针段：一次浏览器访问，不渲帧（G8/运行环境 的数据源）。
 * fonts 判据必须是 check() + FontFace.status：CSS Font Loading规定加载失败也会把
 * FontFaceSet 切到 loaded，仅 document.fonts.ready 无法发现字体回退（SIL-05）。
 */
async function launchProbe(
  opts: Pick<ProbeOptions, 'browserPath' | 'disableWebgl' | 'disableWebgl2'> & { timeoutMs?: number }
) {
  const executablePath = opts.browserPath ?? findCaptureBrowser(process.env as Record<string, string | undefined>)
  if (!executablePath) throw Error('E_BROWSER_MISSING: run node install.mjs')
  const chromeVersion = detectChromeVersion(executablePath)
  const browser = await puppeteer.launch({
    executablePath,
    headless: 'shell',
    ...(opts.timeoutMs === undefined ? {} : { timeout: opts.timeoutMs }),
    args: [
      ...EXPECTED_GL_FLAGS,
      '--no-sandbox',
      '--disable-dev-shm-usage',
      ...(opts.disableWebgl ? ['--disable-webgl', '--disable-webgl2', '--disable-3d-apis'] : []),
      ...(opts.disableWebgl2 ? ['--disable-webgl2'] : [])
    ]
  })
  return { browser, chromeVersion, executablePath }
}

export type CameraWitnessRequest = { consumer: string; name: string; ref: ResultRef }
type CameraObservation = Pick<ScreenProjection, 'viewId' | 'clip' | 'point' | 'viewport'> & {
  /** Producer-local sample actually used by the adopted paint witness. */
  sourceSeconds: number
  depthAttachmentBits: number | null
  visibility: ScreenProjection['visibility']['kind']
  occlusion: Extract<ScreenProjection['visibility'], { kind: 'occluded' }> | null
  subjectBounds: { min: [number, number, number]; max: [number, number, number] } | null
  view: {
    viewProjection: number[]
    referenceUp: [number, number, number]
    right: [number, number, number]
    up: [number, number, number]
  } | null
}
export type CameraWitnessFrame = {
  frame: number
  position: [number, number, number]
  target: [number, number, number]
  fov: number
  roll: number
  observations: Array<CameraObservation | null>
}

/** Inspect the same admitted host's prepared-event channel, before rendering
 * a whole production film. The capture reader must later verify the same set. */
export async function prepareContactAudio(artifact: BuildArtifact, plan: RenderPlan) {
  admitCapture(artifact, plan)
  const timeLimit = plan.thresholds.readinessTimeoutMs
  const { browser } = await launchProbe({})
  try {
    const served = await serveWorkDir(dirname(artifact.entry), artifact.entry)
    let page: Awaited<ReturnType<typeof browser.newPage>> | undefined
    try {
      page = await browser.newPage()
      await page.setViewport({ width: plan.compositionWidth, height: plan.compositionHeight })
      const observed: string[] = []
      page.on('console', (entry) => {
        if (entry.text().startsWith('__renderSdk:contact-audio-')) observed.push(entry.text())
      })
      await page.goto(served.url + '/' + basename(artifact.entry), {
        waitUntil: 'domcontentloaded',
        timeout: timeLimit
      })
      await page.evaluate(async (timeout) => {
        const host = window as Window & { __ready?: Promise<boolean> }
        if (!host.__ready) throw new Error('E_DOMAIN_CONTACT_AUDIO: prepared-event host is missing')
        let timer: ReturnType<typeof setTimeout> | undefined
        try {
          const ready = await Promise.race([
            host.__ready,
            new Promise((_, reject) => {
              timer = setTimeout(() => reject(new Error('E_DOMAIN_CONTACT_AUDIO: preparation timed out')), timeout)
            })
          ])
          if (ready !== true) throw new Error('E_DOMAIN_CONTACT_AUDIO: preparation did not finish')
        } finally {
          clearTimeout(timer)
        }
      }, timeLimit)
      return readContactAudioEvidence(observed.join('\n'), plan, artifact)
    } finally {
      try {
        await page?.close()
      } finally {
        await served.close()
      }
    }
  } finally {
    await browser.close().catch(() => undefined)
  }
}

/**
 * Capture one native focus target in an owned page, never a caller's mounted page.
 * Until a trusted state-recovery contract exists, only an epoch starting at
 * composition zero can reproduce the actual cold initial state of all components.
 */
export async function captureIsolatedFocusFrame(
  artifact: BuildArtifact,
  plan: RenderPlan,
  request: {
    frame: number
    prefix: readonly [from: number, to: number]
    maxPrefixFrames: number
    timeoutMs: number
  }
) {
  const refuse = (reason: string): never => {
    throw new Error('E_DOMAIN_TEMPORAL_CAPTURE: ' + reason)
  }
  const { frame, prefix, maxPrefixFrames, timeoutMs } = request
  if (
    !Number.isSafeInteger(frame) ||
    frame < 0 ||
    frame >= plan.durationFrames ||
    !Array.isArray(prefix) ||
    prefix.length !== 2 ||
    prefix[0] !== 0 ||
    prefix[1] !== frame ||
    !Number.isSafeInteger(maxPrefixFrames) ||
    maxPrefixFrames < frame ||
    !Number.isSafeInteger(timeoutMs) ||
    timeoutMs <= 0 ||
    timeoutMs > 2 ** 31 - 1
  )
    refuse('explicit bounded prefix [0, target) and positive timeout required')
  if (plan.cuts.some((cut) => cut.kind === 'hard' && cut.frame > 0 && cut.frame <= frame))
    refuse('prefix and target cannot cross a hard cut')
  const { compositionWidth: width, compositionHeight: height, compositionId: id, fps } = plan
  if (
    ![width, height].every((value) => Number.isSafeInteger(value) && value > 0) ||
    width !== plan.outputWidth ||
    height !== plan.outputHeight
  )
    refuse('native capture requires matching composition and output pixel dimensions')

  const credential = admitCapture(artifact, plan)
  const entry = artifact.entry
  const planDigest = digestOf(plan)
  if (planDigest !== artifact.planDigest) refuse('full render plan differs from the compiled artifact')
  const start = performance.now()
  const { browser } = await launchProbe({ timeoutMs })
  let timer: ReturnType<typeof setTimeout> | undefined
  let served: Awaited<ReturnType<typeof serveWorkDir>> | undefined
  let context: Awaited<ReturnType<typeof browser.createBrowserContext>> | undefined
  let timedOut = false
  const run = async () => {
    served = await serveWorkDir(dirname(entry), entry)
    const base = served.url
    const remaining = timeoutMs - (performance.now() - start)
    if (remaining <= 0) refuse('capture timed out')
    const deadline = new Promise<never>((_, reject) => {
      timer = setTimeout(() => {
        timedOut = true
        reject(new Error('E_DOMAIN_TEMPORAL_CAPTURE: capture timed out'))
        browser.process()?.kill('SIGKILL')
      }, Math.ceil(remaining))
    })
    const capture = async () => {
      context = await browser.createBrowserContext()
      const page = await context.newPage()
      const url = base + '/' + encodeURIComponent(basename(entry))
      await page.setViewport({ width, height, deviceScaleFactor: 1 })
      await page.goto(url, { waitUntil: 'domcontentloaded' })
      type FocusEpoch = { owner: string; from: number; sourceSeconds: number; subject?: ResultRef | null }
      type FocusReceipt = { frame: number; history: 'epoch-start' | 'committed' }
      const target = await page.evaluate(
        async ({ frame, id, fps }) => {
          const host = window as Window & {
            __ready?: Promise<boolean>
            __timelines?: Record<
              string,
              {
                time(seconds: number, suppressEvents: boolean): void
                eventCallback(event: 'onUpdate'): () => void
              }
            >
            __framegantryReadFocusEpoch?: (frame: number) => FocusEpoch | null
            __framegantrySubmitFocusedFrame?: (frame: number) => FocusReceipt
          }
          if ((await host.__ready) !== true) throw new Error('E_DOMAIN_TEMPORAL_CAPTURE: native host not ready')
          const timeline = host.__timelines?.[id]
          const epoch = host.__framegantryReadFocusEpoch?.(frame)
          const submit = host.__framegantrySubmitFocusedFrame
          if (!timeline || !epoch || epoch.from !== 0 || !submit)
            throw new Error('E_DOMAIN_TEMPORAL_CAPTURE: target has no reconstructible focus epoch at composition start')
          for (let sample = 0; sample < frame; sample++) {
            const step = host.__framegantryReadFocusEpoch?.(sample)
            if (!step || step.owner !== epoch.owner || step.from !== epoch.from)
              throw new Error('E_DOMAIN_TEMPORAL_CAPTURE: replay left the declared focus owner or epoch')
            timeline.time(sample / fps, true)
            timeline.eventCallback('onUpdate')()
          }
          timeline.time(frame / fps, true)
          const receipt = submit(frame)
          const accepted = host.__framegantryReadFocusEpoch?.(frame)
          if (
            receipt.frame !== frame ||
            receipt.history !== (frame === 0 ? 'epoch-start' : 'committed') ||
            accepted?.owner !== epoch.owner ||
            accepted.from !== epoch.from ||
            accepted.subject === undefined
          )
            throw new Error('E_DOMAIN_TEMPORAL_CAPTURE: native submission did not accept the requested frame')
          return {
            frame,
            owner: epoch.owner,
            sourceSeconds: epoch.sourceSeconds,
            epochStart: epoch.from,
            subject: accepted.subject
          }
        },
        { frame, id, fps }
      )
      const png = await page.screenshot({ type: 'png', captureBeyondViewport: false })
      if (page.url() !== url) refuse('capture navigated away from the admitted page')
      admitCapture(artifact, plan)
      if (artifact.entry !== entry || digestOf(plan) !== planDigest)
        refuse('entry or render plan changed during capture')
      return { png, receipt: { ...target, planDigest, credentialDigest: credential.digest } }
    }
    return Promise.race([capture(), deadline])
  }
  const [result] = await Promise.allSettled([run()])
  const cleanupErrors: unknown[] = []
  const collect = (error: unknown) => {
    cleanupErrors.push(error)
  }
  try {
    await context?.close().catch(collect)
    await browser.close().catch(collect)
    await served?.close().catch(collect)
  } finally {
    if (timer) clearTimeout(timer)
  }
  if (result.status === 'rejected') throw result.reason
  if (timedOut) refuse('capture timed out')
  if (cleanupErrors.length) throw new AggregateError(cleanupErrors, 'E_DOMAIN_TEMPORAL_CAPTURE: cleanup failed')
  return result.value
}

/** Own one local browser; each candidate builds and draws through its actual narrowed view. */
export async function openCameraWitness() {
  const { browser } = await launchProbe({})
  return {
    async read(
      indexHtml: string,
      width: number,
      height: number,
      timeLimit: number,
      frames: ReadonlyArray<{ frame: number; requests: CameraWitnessRequest[] }>
    ): Promise<CameraWitnessFrame[]> {
      const served = await serveWorkDir(dirname(indexHtml), indexHtml)
      let page: Awaited<ReturnType<typeof browser.newPage>> | undefined
      try {
        page = await browser.newPage()
        page.setDefaultTimeout(timeLimit)
        await page.setViewport({ width, height })
        const root = served.url + '/' + basename(indexHtml)
        await page.goto(root, { waitUntil: 'domcontentloaded', timeout: timeLimit })
        return await page.evaluate(
          async (input, timeout) => {
            const host = window as unknown as {
              __ready?: Promise<unknown>
              __framegantryCameraWitness?: (frame: number, requests: CameraWitnessRequest[]) => CameraWitnessFrame
            }
            if (!host.__ready || !host.__framegantryCameraWitness)
              throw new Error('E_CAMERA_WITNESS: missing host observation')
            let timer: ReturnType<typeof setTimeout> | undefined
            try {
              await Promise.race([
                host.__ready,
                new Promise((_, reject) => {
                  timer = setTimeout(() => reject(new Error('E_CAMERA_WITNESS: host did not become ready')), timeout)
                })
              ])
              return input.map(({ frame, requests }) => host.__framegantryCameraWitness!(frame, requests))
            } finally {
              clearTimeout(timer)
            }
          },
          frames,
          timeLimit
        )
      } finally {
        try {
          await page?.close()
        } finally {
          await served.close()
        }
      }
    },
    close: () => browser.close()
  }
}

// 复用前重新探测当前执行设备。该观测仅用于比对，不能代替出片页的渲染器记录。
export async function probeCaptureDevice(needsWebgl: boolean) {
  const { browser, executablePath } = await launchProbe({})
  try {
    const version = (await browser.version()).match(/Chrome\/([\d.]+)/)?.[1]
    if (!version) throw new Error('E_BROWSER_VERSION')
    const renderer = needsWebgl
      ? await (
          await browser.newPage()
        ).evaluate(() => {
          const gl = document.createElement('canvas').getContext('webgl2')
          const ext = gl?.getExtension('WEBGL_debug_renderer_info')
          return gl && ext ? String(gl.getParameter(ext.UNMASKED_RENDERER_WEBGL)) : ''
        })
      : ''
    return { chromeVersion: version, browserPath: executablePath, renderer }
  } finally {
    await browser.close()
  }
}

/** 由 Puppeteer 在页面上下文执行。保留主动加载失败的原因，同时检查真实回退。 */
export async function probeFonts(families: string[]): Promise<ProbeReport['fonts']['families']> {
  const results: ProbeReport['fonts']['families'] = []
  const faces = Array.from(document.fonts as unknown as Iterable<FontFace>)
  for (const family of families) {
    const query = '16px "' + family + '"'
    let loadError: string | undefined
    try {
      await document.fonts.load(query)
    } catch (error) {
      loadError = String((error as Error)?.message ?? error)
    }
    const face = faces.find((x) => x.family.replace(/["']/g, '') === family)
    results.push({
      family,
      status: face?.status ?? 'unloaded',
      checkOk: document.fonts.check(query),
      ...(loadError !== undefined ? { loadError } : {})
    })
  }
  return results
}

export async function probePage(opts: ProbeOptions): Promise<ProbeReport> {
  const { browser, chromeVersion } = await launchProbe(opts)
  const served = await serveWorkDir(opts.indexHtml.replace(/[^/]*$/, '') || '.', opts.indexHtml)
  try {
    const page = await browser.newPage()
    const url = served.url + '/' + basename(opts.indexHtml)
    await page.goto(url, { waitUntil: 'domcontentloaded', timeout: opts.readinessTimeoutMs }).catch(() => undefined)
    const result = await page.evaluate(
      async (timeoutMs: number, needWebgl2: boolean) => {
        const out: Record<string, unknown> = {
          webglContextCreated: false,
          readyResolved: false,
          readyMs: -1,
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

        const readyPromises: Array<{ instancePath: string; resolved: boolean; ms: number; error?: string }> = []
        const sdk = (window as unknown as { __renderSdk?: { instances?: Array<{ p: string }> } }).__renderSdk
        void sdk
        const winReady = (window as unknown as { __ready?: Promise<unknown> }).__ready
        if (winReady) {
          const t1 = Date.now()
          let r: unknown = '__timeout__'
          let readyError: string | undefined
          try {
            r = await withTimeout(winReady)
          } catch (err) {
            // __ready 被拒绝 = 就绪失败（mount 抛错 / required 资产加载失败）。
            // 记成「未就绪 + 原因」，不是让探针自己崩掉（否则 就绪检查 拿不到可归因的证据）。
            readyError = String((err as Error)?.message ?? err)
          }
          readyPromises.push({
            instancePath: '/',
            resolved: r !== '__timeout__' && readyError === undefined,
            ms: Date.now() - t1,
            ...(readyError === undefined ? {} : { error: readyError })
          })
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
      opts.readinessTimeoutMs,
      opts.requiresThree === true
    )

    const r = result as {
      webglContextCreated: boolean
      readyResolved: boolean
      readyMs: number
      readyPromises: Array<{ instancePath: string; resolved: boolean; ms: number; error?: string }>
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
        families: await page.evaluate(probeFonts, opts.families)
      },
      readyPromises: r.readyPromises.map((x) => ({ ...x, ...(x.error === undefined ? {} : { error: x.error }) })),
      images: r.images,
      pendingRequests: r.pending,
      timedOut: !r.readyResolved
    }
  } finally {
    await browser.close().catch(() => undefined)
    await served.close().catch(() => undefined)
  }
}
