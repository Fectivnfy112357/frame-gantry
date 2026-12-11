import assert from 'node:assert/strict'
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { build } from 'esbuild'
import { PNG } from 'pngjs'
import puppeteer from 'puppeteer-core'
import { detectChromeVersion, findCaptureBrowser } from '../../packages/engine/runtime/src/render-env.ts'
import { encodeSrgb8V1, encodeSrgbV1 } from '../../packages/engine/compiler/src/color/v1.ts'
import type { EncodeSpec } from '../../packages/engine/schema/src/index.ts'
import { QP3_DISPLAY_COLORS, QP3_HELD_OUT, QP3_VECTORS } from '../fixtures/quality-qp3/vectors.ts'
import { THREE_SUPERSAMPLE_N } from '../../packages/engine/compiler/src/adapters/three-page.ts'
import { PIXI_SUPERSAMPLE_N } from '../../packages/engine/compiler/src/adapters/pixi-page.ts'
import { SUPERSAMPLE_N } from '../../packages/engine/compiler/src/supersample.ts'

/**
 * CT-QC-08：三模态色板、透明度、输出标签与错配反例（QP3-01 首建技术基线）。
 *
 * 环境：冻结的捕获浏览器（hyperframes 自带 chrome-headless-shell，可被 QP3_CHROME 覆盖）。
 * 真值：QP3_VECTORS 的独立手算字面量，不是实现回读。
 * 场景两路都要过：post 开（合成趟做映射）与 post 关（材质管线做映射）。
 */
const OUT = process.env.QP3_OUTPUT
const chrome = process.env.QP3_CHROME ?? findCaptureBrowser(process.env, homedir())
const opts = { skip: !chrome && 'no capture browser: set QP3_CHROME or install the hyperframes chrome-headless-shell' }

const PAGE = [
  "import * as T from 'three'",
  "import * as P from 'pixi.js'",
  "import { installThreeRuntime } from './packages/engine/compiler/src/adapters/three-page.ts'",
  'window.THREE = T',
  'const tokens = {' +
    "'color.surface':'#000000','camera.fov':'45','camera.near':'0.1','camera.far':'100'," +
    "'material.roughness':'0.5','material.metalness':'0'," +
    "'light.key.intensity':'0','light.key.color':'#ffffff','light.fill.intensity':'0','light.fill.color':'#ffffff'," +
    "'light.ambient.intensity':'0','light.ambient.color':'#ffffff','light.shadow.softness':'0.5'," +
    "'post.bloom.threshold':'1','post.bloom.strength':'0','post.grain.amount':'0','post.vignette':'0'}",
  "function cfg(postOn, instance) { return { instancePath: instance, width: 64, height: 64, tokens: tokens, clearColor: '#000000',",
  '  camera: { fov: 45, near: 0.1, far: 100, position: [0, 0, 6], lookAt: [0, 0, 0] },',
  '  material: { roughness: 0.5, metalness: 0, clearcoat: null, transmission: null, ior: null },',
  "  light: { key: { intensity: 0, color: '#ffffff' }, fill: { intensity: 0, color: '#ffffff' }, ambient: { intensity: 0, color: '#ffffff' } },",
  '  shadows: { enabled: false, mapSize: 256, softness: 0.5 },',
  '  post: { enabled: postOn, bloom: { threshold: 1, strength: 0 }, grain: 0, vignette: 0, dof: null } } }',
  'function readCenter(host) {',
  "  const canvas = host.querySelector('canvas')",
  "  const gl = canvas.getContext('webgl2') || canvas.getContext('webgl')",
  '  const px = new Uint8Array(4)',
  '  gl.readPixels(canvas.width >> 1, canvas.height >> 1, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px)',
  '  return [px[0], px[1], px[2], px[3]]',
  '}',
  'window.qp3Three = async function (vectors) {',
  '  const out = []',
  '  const runtime = installThreeRuntime(window)',
  "  for (const mode of ['composite', 'material']) {",
  "    const host = document.createElement('div')",
  '    document.body.append(host)',
  "    const api = runtime.create(host, cfg(mode === 'composite', '/qp3/' + mode))",
  '    const mat = new T.MeshBasicMaterial({ color: new T.Color().setRGB(0, 0, 0, T.LinearSRGBColorSpace) })',
  '    const mesh = new T.Mesh(new T.PlaneGeometry(40, 40), mat)',
  '    api.scene.add(mesh)',
  '    for (const v of vectors) {',
  '      mat.color.setRGB(v.linear[0], v.linear[1], v.linear[2], T.LinearSRGBColorSpace)',
  '      api.render(0)',
  '      out.push({ mode: mode, name: v.name, px: readCenter(host) })',
  '    }',
  '    api.dispose()',
  '    host.remove()',
  '  }',
  '  return out',
  '}',
  'window.qp3Pixi = async function (colors) {',
  '  const app = new P.Application({ width: 64, height: 64, antialias: false, resolution: 1, autoStart: false, backgroundColor: 0x000000 })',
  '  document.body.append(app.view)',
  '  const g = new P.Graphics()',
  '  app.stage.addChild(g)',
  '  const out = []',
  '  for (const c of colors) {',
  '    g.clear()',
  '    g.beginFill(c.value, 1)',
  '    g.drawRect(0, 0, 64, 64)',
  '    g.endFill()',
  '    app.renderer.render(app.stage)',
  "    const gl = app.view.getContext('webgl2') || app.view.getContext('webgl')",
  '    const px = new Uint8Array(4)',
  '    gl.readPixels(32, 32, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px)',
  '    out.push({ name: c.name, hex: c.hex, px: [px[0], px[1], px[2], px[3]] })',
  '  }',
  '  return out',
  '}',
  'window.qp3Ready = true'
].join('\n')

const pageUrl = () => import.meta.url

async function bundlePage(): Promise<string> {
  const { outputFiles } = await build({
    stdin: { contents: PAGE, resolveDir: process.cwd() },
    bundle: true,
    write: false,
    platform: 'browser',
    logLevel: 'silent'
  })
  return outputFiles[0]!.text
}

/**
 * 捕获进程树的峰值内存（Linux /proc）：每个进程的 VmHWM 求和。
 * 口径：这是**上限**——各进程峰值不发生在同一时刻；不在树里的进程（例如独立 GPU 进程）不计。
 */
function captureTreePeakKb(rootPid: number): { kb: number; processes: number } {
  const stat = (pid: number): number | null => {
    try {
      const text = readFileSync('/proc/' + pid + '/stat', 'utf8')
      const close = text.lastIndexOf(')')
      const fields = text.slice(close + 2).split(' ')
      return Number(fields[1])
    } catch {
      return null
    }
  }
  const hwm = (pid: number): number => {
    try {
      const m = readFileSync('/proc/' + pid + '/status', 'utf8').match(/VmHWM:\s+(\d+) kB/)
      return m ? Number(m[1]) : 0
    } catch {
      return 0
    }
  }
  if (!existsSync('/proc/' + rootPid)) return { kb: 0, processes: 0 }
  const children = new Map<number, number[]>()
  for (const name of readdirSync('/proc')) {
    if (!/^\d+$/.test(name)) continue
    const pid = Number(name)
    const ppid = stat(pid)
    if (ppid === null) continue
    const list = children.get(ppid) ?? []
    list.push(pid)
    children.set(ppid, list)
  }
  let kb = 0
  let processes = 0
  const queue = [rootPid]
  while (queue.length > 0) {
    const pid = queue.pop() as number
    kb += hwm(pid)
    processes++
    for (const child of children.get(pid) ?? []) queue.push(child)
  }
  return { kb, processes }
}

const px = (png: PNG, x: number, y: number): [number, number, number, number] =>
  Array.from(png.data.subarray((y * png.width + x) * 4, (y * png.width + x) * 4 + 4)) as [
    number,
    number,
    number,
    number
  ]

/** 601 亮度系数（错误矩阵的反例来源）：用它映射饱和红会明显偏亮 */
function toneMapWrongLuma(rgb: [number, number, number]): [number, number, number] {
  const y = 0.299 * rgb[0] + 0.587 * rgb[1] + 0.114 * rgb[2]
  const d = 1 + y
  const l = y / d
  const c1: [number, number, number] = [rgb[0] / d, rgb[1] / d, rgb[2] / d]
  const m = Math.max(c1[0], c1[1], c1[2])
  if (m <= 1) return c1
  const k = (1 - l) / (m - l)
  return [l + (c1[0] - l) * k, l + (c1[1] - l) * k, l + (c1[2] - l) * k]
}

test('CT-QC-08 三模态色板、场景映射两路、输出标签与错配反例', opts, async () => {
  assert.ok(chrome, 'capture browser')
  const bundle = await bundlePage()
  const started = process.hrtime.bigint()
  const browser = await puppeteer.launch({
    executablePath: chrome,
    headless: true,
    args: [
      '--no-sandbox',
      '--disable-dev-shm-usage',
      '--use-angle=swiftshader',
      '--enable-unsafe-swiftshader',
      '--force-color-profile=srgb'
    ]
  })
  const version = await browser.version()
  const browserPid = browser.process()?.pid
  const results: Record<string, unknown> = { browser: version, chromeVersion: detectChromeVersion(chrome) }
  try {
    const page = await browser.newPage()
    await page.setViewport({ width: 320, height: 120, deviceScaleFactor: 1 })
    await page.setContent(
      '<body style="margin:0;background:#000">' +
        QP3_DISPLAY_COLORS.map(
          (c, i) =>
            '<div id="sw' +
            i +
            '" style="position:absolute;left:' +
            i * 60 +
            'px;top:0;width:60px;height:60px;background:' +
            c.hex +
            '"></div>'
        ).join('') +
        '</body>'
    )
    await page.addScriptTag({ content: bundle })
    await page.waitForFunction(() => Boolean((window as { qp3Ready?: boolean }).qp3Ready), { timeout: 10000 })

    // 1) three 两路：合成趟与材质趟
    const vectors = [...QP3_VECTORS, ...QP3_HELD_OUT].map((v) => ({ name: v.name, linear: [...v.linear] }))
    const t0 = process.hrtime.bigint()
    const three = (await page.evaluate(
      (vs) => (window as unknown as { qp3Three: (v: unknown) => Promise<unknown> }).qp3Three(vs),
      vectors
    )) as Array<{ mode: string; name: string; px: [number, number, number, number] }>
    const threeRepeat = (await page.evaluate(
      (vs) => (window as unknown as { qp3Three: (v: unknown) => Promise<unknown> }).qp3Three(vs),
      vectors
    )) as Array<{ mode: string; name: string; px: [number, number, number, number] }>
    const threeMs = Number(process.hrtime.bigint() - t0) / 1e6

    // 2) pixi：显示参考层，恒等
    const pixi = (await page.evaluate(
      (cs) => (window as unknown as { qp3Pixi: (c: unknown) => Promise<unknown> }).qp3Pixi(cs),
      QP3_DISPLAY_COLORS.map((c) => ({ name: c.name, hex: c.hex, value: Number.parseInt(c.hex.slice(1), 16) }))
    )) as Array<{ name: string; hex: string; px: [number, number, number, number] }>

    // 3) DOM：同一页面上的 sRGB 背景，截图读回（顺带取 PNG 标签事实）
    const shot = await page.screenshot({ type: 'png' })
    const domPng = PNG.sync.read(Buffer.from(shot))
    const dom = QP3_DISPLAY_COLORS.map((c, i) => ({
      name: c.name,
      hex: c.hex,
      px: px(domPng, i * 60 + 30, 30)
    }))

    // 4) 误差表：场景两路对独立向量
    const rows: Array<Record<string, unknown>> = []
    let worstScene = 0
    for (const mode of ['composite', 'material'] as const) {
      for (const v of [...QP3_VECTORS, ...QP3_HELD_OUT]) {
        const got = three.find((r) => r.mode === mode && r.name === v.name)
        assert.ok(got, 'measured ' + mode + '/' + v.name)
        const diff = [0, 1, 2].map((i) => Math.abs(got!.px[i]! - v.srgb8[i]!))
        worstScene = Math.max(worstScene, ...diff)
        rows.push({ mode, name: v.name, expected: v.srgb8, measured: got!.px.slice(0, 3), diff, alpha: got!.px[3] })
        assert.ok(Math.max(...diff) <= 1, 'scene ' + mode + ' ' + v.name + ' within 1 LSB, diff=' + diff)
        assert.equal(got!.px[3], 255, 'scene ' + mode + ' ' + v.name + ' is opaque')
      }
    }
    // 重复波动：同一向量第二次整链重算必须逐位相同
    let repeatMismatch = 0
    for (let i = 0; i < three.length; i++) {
      const a = three[i]!.px
      const b = threeRepeat[i]!.px
      if (a[0] !== b[0] || a[1] !== b[1] || a[2] !== b[2]) repeatMismatch++
    }
    assert.equal(repeatMismatch, 0, 'repeat run is bit-identical')

    // 5) 显示参考层恒等（DOM + pixi），不受场景映射影响
    for (const d of dom) {
      const want = QP3_DISPLAY_COLORS.find((c) => c.name === d.name)!.srgb8
      assert.deepEqual(d.px.slice(0, 3), want, 'dom ' + d.name + ' identity')
    }
    for (const p of pixi) {
      const want = QP3_DISPLAY_COLORS.find((c) => c.name === p.name)!.srgb8
      assert.deepEqual(p.px.slice(0, 3), want, 'pixi ' + p.name + ' identity')
    }

    // 5b) AA 与采样格策略未变（计划 §3 范围：不动 three/pixi antialias:false 与采样格 1）
    assert.equal(THREE_SUPERSAMPLE_N, 1, 'three keeps sampling grid 1')
    assert.equal(PIXI_SUPERSAMPLE_N, 1, 'pixi keeps sampling grid 1')
    assert.equal(SUPERSAMPLE_N, 4, 'DOM keeps its 4x4 supersampling')

    // 6) 反例可区分：错误矩阵/漏编码/双编码必须明显偏离实测，否则这套判据什么都抓不住
    const red = QP3_VECTORS.find((v) => v.name === 'red-y4')!
    const gray = QP3_VECTORS.find((v) => v.name === 'gray-y1')!
    const measuredRed = three.find((r) => r.mode === 'composite' && r.name === 'red-y4')!.px
    const measuredGray = three.find((r) => r.mode === 'composite' && r.name === 'gray-y1')!.px
    const wrong601 = encodeSrgb8V1(toneMapWrongLuma([...red.linear]))
    const skipEncode = gray.mapped.map((c) => Math.round(Math.min(1, Math.max(0, c)) * 255))
    const doubleEncode = gray.mapped.map((c) => Math.round(encodeSrgbV1(encodeSrgbV1(c)) * 255))
    assert.ok(Math.abs(wrong601[1]! - measuredRed[1]!) > 3, 'wrong luma matrix is separable: ' + wrong601[1])
    assert.ok(Math.abs(skipEncode[0]! - measuredGray[0]!) > 3, 'skipping the OETF is separable: ' + skipEncode[0])
    assert.ok(Math.abs(doubleEncode[0]! - measuredGray[0]!) > 3, 'double encoding is separable: ' + doubleEncode[0])

    // 7) PNG 标签事实：记录 Chromium 实际写了哪些色彩块，不推断（读原始字节，不是解码后的像素）
    const chunkTypes: string[] = []
    {
      const raw = Buffer.from(shot)
      let at = 8
      while (at + 12 <= raw.length) {
        const len = raw.readUInt32BE(at)
        const type = raw.subarray(at + 4, at + 8).toString('latin1')
        chunkTypes.push(type)
        at += 12 + len
        if (type === 'IEND') break
      }
    }
    assert.ok(chunkTypes.includes('IHDR') && chunkTypes.includes('IEND'), 'png chunk walk is self-consistent')
    results.chunks = chunkTypes
    results.sceneRows = rows
    results.worstSceneLsb = worstScene
    results.repeatMismatch = repeatMismatch
    results.dom = dom
    results.pixi = pixi
    results.counterexamples = { wrong601, skipEncode, doubleEncode }
    // 字段名易误读：它覆盖两次整链评估（2 路 × 12 向量 × 2 次）
    results.threeMsBothRuns = threeMs
    results.threeMsPerRun = threeMs
    if (browserPid !== undefined) {
      const peak = captureTreePeakKb(browserPid)
      results.captureTreePeakKb = peak.kb
      results.captureTreeProcesses = peak.processes
    }
    results.totalMs = Number(process.hrtime.bigint() - started) / 1e6
    results.rssBytes = process.memoryUsage().rss
    console.log(
      'CT-QC-08 ' + JSON.stringify({ browser: version, worstSceneLsb: worstScene, threeMs, chunks: chunkTypes })
    )
    if (OUT) {
      mkdirSync(OUT, { recursive: true })
      writeFileSync(join(OUT, 'ct-qc-08.json'), JSON.stringify(results, null, 2))
      writeFileSync(join(OUT, 'ct-qc-08-dom.png'), Buffer.from(shot))
    }
    void pageUrl
  } finally {
    await browser.close()
  }
})

test('CT-QC-08 输出标签：静帧按 sRGB 缺省、异构 profile 不支持、视频三项与 limited range 从码流读回', async () => {
  const { encodeFrames } = await import('../../packages/engine/postprocess/src/encode.ts')
  const { pngColorProfile, assertStillProfileReadable, probeVideoColor, assertVideoColorTags } =
    await import('../../packages/engine/postprocess/src/labels.ts')
  const LABEL_DIR = join(process.cwd(), 'out/quality-convergence/QP3/labels')
  const framesDir = join(LABEL_DIR, 'frames')
  mkdirSync(framesDir, { recursive: true })

  // 1) 真实 Chromium PNG：没有 sRGB/gAMA/iCCP 块 → 按约定视为 sRGB，但 labeled 必须是 'none'
  const screenshot = PNG.sync.write(new PNG({ width: 4, height: 4 }))
  const bare = pngColorProfile(screenshot)
  assert.equal(bare.labeled, 'none', 'an unlabelled SDR still is assumed sRGB, not claimed as tagged')
  assert.deepEqual(bare.chunks, [])

  // 2) 带非 sRGB iCCP：明示不支持（不猜）
  const withIccp = Buffer.from(screenshot)
  const insert = Buffer.from([0, 0, 0, 1, 0x69, 0x43, 0x43, 0x50, 0x01, 0x02, 0x03, 0x04])
  const ihdrEnd = 8 + 12 + withIccp.readUInt32BE(8 + 0)
  const patched = Buffer.concat([withIccp.subarray(0, ihdrEnd), insert, withIccp.subarray(ihdrEnd)])
  assert.equal(pngColorProfile(patched).labeled, 'other-profile')
  assert.throws(() => assertStillProfileReadable(patched), /E_STILL_PROFILE_UNKNOWN/)

  // 3) 真 ffmpeg 编码 3 帧，从码流读回颜色标记
  for (let i = 1; i <= 3; i++) {
    const png = new PNG({ width: 8, height: 8 })
    for (let k = 0; k < png.data.length; k += 4) {
      png.data[k] = 200
      png.data[k + 1] = 40 + i
      png.data[k + 2] = 10
      png.data[k + 3] = 255
    }
    writeFileSync(join(framesDir, 'frame_' + String(i).padStart(6, '0') + '.png'), PNG.sync.write(png))
  }
  const outFile = join(LABEL_DIR, 'labelled.mp4')
  const encodeSpec: EncodeSpec = {
    codec: 'h264',
    pix_fmt: 'yuv420p',
    colorPrimaries: 'bt709',
    colorTransfer: 'bt709',
    colorMatrix: 'bt709',
    streamLayout: 'video'
  }
  const film = await encodeFrames({ fps: 30, encodeSpec, outFile, framesDir, durationFrames: 3 })
  assert.equal(film.frames, 3)
  const tags = await probeVideoColor(outFile)
  assertVideoColorTags(tags, { primaries: 'bt709', transfer: 'bt709', space: 'bt709', range: 'tv' })
  assert.deepEqual(tags, { primaries: 'bt709', transfer: 'bt709', space: 'bt709', range: 'tv' })
  if (OUT) {
    mkdirSync(OUT, { recursive: true })
    writeFileSync(join(OUT, 'ct-qc-08-labels.json'), JSON.stringify({ bare, tags }, null, 2))
  }
})
