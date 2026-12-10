/**
 * WebGL 渲染路径的**执行面**：用 puppeteer-core 驱动锁版本 chrome-headless-shell，
 * 把 three 的 WebGLRenderer（ANGLE + SwiftShader）当成引擎里的光栅后端。
 *
 * 为什么是浏览器：GL 不能从 Node 进程直接调（本仓不引原生绑定），所以执行环境从
 * 「Node 进程内」变成「一个 headless Chrome 进程」——这是这条路径的固定代价，
 * 不是实现瑕疵。浏览器版本、GL 后端由调用方传入并在启动后实测核对（不匹配就拒绝）。
 *
 * 只换执行层：输入仍是 engine.ts 的 RenderInput，输出仍是 RasterImage；
 * solid/mesh 与 solid/assembly 的契约不变。
 */
import { readFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import { build as esbuild } from 'esbuild'
import puppeteer from 'puppeteer-core'
import type { RenderInput, RasterImage, RenderStats } from './engine.ts'
import { buildWebGLScene } from './webgl-scene.ts'
import { MATERIALS } from '../look/materials.ts'

export interface WebGLRenderOptions {
  /** 浏览器二进制（锁版本口径的唯一来源在 runtime/render-env.ts 的 CAPTURE_BROWSER） */
  browserPath: string
  /** 期望版本（如 158.0.8127.88）；给了就必须与实测一致，否则拒绝启动 */
  expectedChromeVersion?: string
  /** 额外 Chromium 参数（SwiftShader 三项由调用方从 runtime 传入，避免第二份拷贝） */
  glArgs: readonly string[]
  /** 把注入的 bundle 与耗时留档（诊断用） */
  bundleOut?: string
}

export interface WebGLFrameRequest {
  eye?: [number, number, number]
  target?: [number, number, number]
}

export interface WebGLRenderDetail {
  browserVersion: string
  glVersion: string
  glRenderer: string | null
  threeRevision: string
  chromeVersion: string
  exposure: number
  probeMedianLinear: number
  probeRaw: number
  probeMs: number
  bundleMs: number
  launchMs: number
  initMs: number
  trianglesSubmitted: number
  /** three 的 info.render.triangles：含阴影 pass 与双面，故大于唯一三角形数 */
  trianglesSubmittedByThree?: number
  groups: number
  materials: number
  lights: number
}

export interface WebGLFrameResult {
  image: RasterImage
  stats: RenderStats
  timing: { renderMs: number; readMs: number; wallMs: number; drawCalls: number }
}

export interface WebGLSceneRenderer {
  detail: WebGLRenderDetail
  render(req?: WebGLFrameRequest): Promise<WebGLFrameResult>
  close(): Promise<void>
}

let bundleCache: { code: string; ms: number } | null = null

async function browserBundle(): Promise<{ code: string; ms: number }> {
  if (bundleCache) return bundleCache
  const entry = fileURLToPath(new URL('./webgl-browser.mjs', import.meta.url))
  const t0 = Date.now()
  const out = await esbuild({
    entryPoints: [entry],
    bundle: true,
    format: 'iife',
    platform: 'browser',
    target: ['chrome120'],
    write: false,
    logLevel: 'silent',
    legalComments: 'none'
  })
  const file = out.outputFiles?.[0]
  if (!file) throw new Error('E_WEBGL_BUNDLE: esbuild 没有产出（入口 ' + entry + '）')
  bundleCache = { code: file.text, ms: Date.now() - t0 }
  return bundleCache
}

function statsFrom(image: RasterImage, detail: WebGLRenderDetail, ms: number): RenderStats {
  const { width, height, data } = image
  const n = width * height
  let sum = 0
  let hi = 0
  let lo = 0
  for (let i = 0; i < n; i++) {
    const r = (data[i * 4] as number) / 255
    const g = (data[i * 4 + 1] as number) / 255
    const b = (data[i * 4 + 2] as number) / 255
    const l = 0.2126 * r + 0.7152 * g + 0.0722 * b
    sum += l
    if (l >= 0.999) hi++
    if (l <= 0.001) lo++
  }
  const glassTriangles = 0 // 由调用方填充（这里没有材质→组的反查，见 buildGlassTriangles）
  return {
    width,
    height,
    triangles: detail.trianglesSubmitted,
    drawnTriangles: detail.trianglesSubmitted,
    glassTriangles,
    lights: detail.lights,
    shadowRes: 0,
    ms,
    exposure: detail.exposure,
    ev: Math.log2(detail.exposure),
    meanLuma: sum / n,
    clippedHighlight: hi / n,
    clippedShadow: lo / n,
    reflection: false,
    materials: detail.materials,
    reflectionCoverage: 0,
    aoMean: 1
  }
}

function glassTrianglesOf(input: RenderInput): number {
  let n = 0
  for (const s of input.solids) {
    const m = MATERIALS[s.look]
    if (m && (m.transmission ?? 0) > 0.05) n += s.mesh.tri.length / 3
  }
  return n
}

/** 打开一个可复用会话：场景只上传一次，之后每帧只改相机，避免逐帧重传几何。 */
export async function openWebGLRenderer(
  input: RenderInput,
  opts: WebGLRenderOptions
): Promise<WebGLSceneRenderer> {
  const doc = buildWebGLScene(input)
  const bundle = await browserBundle()
  if (opts.bundleOut) {
    const { writeFile, mkdir } = await import('node:fs/promises')
    const { dirname } = await import('node:path')
    await mkdir(dirname(opts.bundleOut), { recursive: true })
    await writeFile(opts.bundleOut, bundle.code)
  }

  const tLaunch = Date.now()
  const browser = await puppeteer.launch({
    executablePath: opts.browserPath,
    headless: 'shell',
    defaultViewport: { width: doc.width, height: doc.height, deviceScaleFactor: 1 },
    args: [
      ...opts.glArgs,
      '--disable-gpu-compositing',
      '--no-sandbox',
      '--disable-dev-shm-usage',
      '--hide-scrollbars',
      '--force-device-scale-factor=1',
      '--disable-background-timer-throttling',
      '--disable-renderer-backgrounding',
      '--disable-backgrounding-occluded-windows'
    ]
  })
  const launchMs = Date.now() - tLaunch

  const page = await browser.newPage()
  const pageErrors: string[] = []
  page.on('pageerror', (e: unknown) => pageErrors.push(e instanceof Error ? e.message : String(e)))

  const browserVersion = await browser.version()
  const chromeVersion = browserVersion.replace(/^HeadlessChrome\//, '')
  if (opts.expectedChromeVersion && chromeVersion !== opts.expectedChromeVersion) {
    await browser.close()
    throw new Error('E_WEBGL_VERSION: 浏览器实测 ' + chromeVersion + '，锁定口径要求 ' + opts.expectedChromeVersion)
  }

  const tInit = Date.now()
  await page.addScriptTag({ content: bundle.code })
  const init = await page.evaluate((payload) => {
    const fg = (globalThis as unknown as { __fgWebGL?: { init: (d: unknown) => unknown } }).__fgWebGL
    if (!fg) throw new Error('E_WEBGL_BUNDLE: window.__fgWebGL 未注册')
    return fg.init(payload)
  }, doc as unknown as Record<string, unknown>) as {
    glVersion: string
    glRenderer: string | null
    threeRevision: string
    probe: { medianLinear: number; raw: number; probeMs: number; exposure: number }
    triangles: number
    groups: number
    materials: number
    lights: number
  }
  const initMs = Date.now() - tInit
  if (pageErrors.length) {
    await browser.close()
    throw new Error('E_WEBGL_PAGE: ' + pageErrors.join(' | '))
  }

  const detail: WebGLRenderDetail = {
    browserVersion,
    chromeVersion,
    threeRevision: init.threeRevision,
    glVersion: init.glVersion,
    glRenderer: init.glRenderer,
    exposure: init.probe.exposure,
    probeMedianLinear: init.probe.medianLinear,
    probeRaw: init.probe.raw,
    probeMs: init.probe.probeMs,
    bundleMs: bundle.ms,
    launchMs,
    initMs,
    trianglesSubmitted: init.triangles,
    groups: init.groups,
    materials: init.materials,
    lights: init.lights
  }
  let closed = false

  return {
    detail,
    async render(req?: WebGLFrameRequest): Promise<WebGLFrameResult> {
      const t0 = Date.now()
      const out = await page.evaluate((r) => {
        const fg = (globalThis as unknown as { __fgWebGL: { render: (q: unknown) => unknown } }).__fgWebGL
        return fg.render(r)
      }, (req ?? {}) as unknown as Record<string, unknown>) as {
        rgba: string
        msRender: number
        msRead: number
        exposure: number
        trianglesDrawn: number
        drawCalls: number
      }
      const wallMs = Date.now() - t0
      const bin = Buffer.from(out.rgba, 'base64')
      const image: RasterImage = {
        width: doc.width,
        height: doc.height,
        data: new Uint8ClampedArray(bin.buffer, bin.byteOffset, bin.byteLength)
      }
      const stats = statsFrom(image, detail, wallMs)
      detail.trianglesSubmittedByThree = out.trianglesDrawn
      stats.glassTriangles = glassTrianglesOf(input)
      stats.shadowRes = doc.key.shadow ? doc.key.shadowRes : 0
      return {
        image,
        stats,
        timing: { renderMs: out.msRender, readMs: out.msRead, wallMs, drawCalls: out.drawCalls }
      }
    },
    async close(): Promise<void> {
      if (closed) return
      closed = true
      await browser.close()
    }
  }
}

/** 一次性便捷入口（单帧）。 */
export async function renderSceneWebGL(input: RenderInput, opts: WebGLRenderOptions): Promise<WebGLFrameResult & { detail: WebGLRenderDetail }> {
  const s = await openWebGLRenderer(input, opts)
  try {
    const r = await s.render()
    return { ...r, detail: s.detail }
  } finally {
    await s.close()
  }
}

/** 供调用方读取 bundle 源码（自检/留档用；不用于渲染）。 */
export async function readBrowserBundle(): Promise<string> {
  const entry = fileURLToPath(new URL('./webgl-browser.mjs', import.meta.url))
  return readFile(entry, 'utf8')
}
