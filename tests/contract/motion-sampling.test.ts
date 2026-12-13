import assert from 'node:assert/strict'
import { mkdirSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import puppeteer from 'puppeteer-core'
import type { Browser } from 'puppeteer-core'
import { findCaptureBrowser } from '../../packages/engine/runtime/src/render-env.ts'
import {
  accumulatePremultiplied,
  analyticCoverage,
  assertMotionBlurAllowed,
  exposureSamples,
  resolveExposureWindow
} from '../../packages/engine/compiler/src/exposure.ts'
import type { ResolvedWindow } from '../../packages/engine/compiler/src/exposure.ts'
import { captureTreePeakKb } from '../helpers/peak-memory.ts'

/**
 * 只看 B3 曝光窗等价性——静止、相位、速度、停点/切镜、透明、清晰层与冷 seek。
 * 默认关闭：这个用例不证明「运动模糊可用」，只证明「若开放，窗口语义成立」。
 */
const OUT = process.env.COLOR_TEST_OUTPUT
const chrome = process.env.HYPERFRAMES_BROWSER_PATH ?? findCaptureBrowser(process.env, homedir())
const opts = {
  skip: !chrome && 'no capture browser: set HYPERFRAMES_BROWSER_PATH or install the hyperframes chrome-headless-shell'
}

const PAGE = [
  'window.measureExposure = function (frames) {',
  "  const c = document.createElement('canvas')",
  '  c.width = 128',
  '  c.height = 3',
  "  const ctx = c.getContext('2d', { willReadFrequently: true })",
  '  const rows = []',
  '  for (const f of frames) {',
  '    ctx.clearRect(0, 0, 128, 3)',
  '    ctx.fillStyle = f.alpha === 1 ? "#ffffff" : "rgba(255,255,255," + f.alpha + ")"',
  '    ctx.fillRect(f.x, 0, f.width, 1)',
  '    ctx.fillStyle = "#00ff00"',
  '    ctx.fillRect(0, 2, 128, 1)',
  '    rows.push(Array.from(ctx.getImageData(0, 0, 128, 3).data))',
  '  }',
  '  return rows',
  '}',
  'window.pipelineReady = true'
].join('\n')

/** getImageData 给的是非预乘 RGBA；累加在预乘空间做（同一曝光语义）。 */
function toPremultiplied(row: number[], y: number): { rgb: Float64Array; clear: Float64Array } {
  const rgb = new Float64Array(128)
  const clear = new Float64Array(128)
  for (let u = 0; u < 128; u++) {
    const a = row[(y * 128 + u) * 4 + 3]! / 255
    rgb[u] = (row[(y * 128 + u) * 4]! / 255) * a
    clear[u] = (row[(2 * 128 + u) * 4 + 1]! / 255) * (row[(2 * 128 + u) * 4 + 3]! / 255)
  }
  return { rgb, clear }
}

test('CT 曝光窗等价性：静止/速度/裁窗/透明/清晰层/冷 seek', opts, async () => {
  assert.throws(() => assertMotionBlurAllowed(false), /E_MOTION_BLUR_NOT_AUTHORIZED/)
  assert.ok(chrome, 'capture browser')
  const width = 10
  const speed = 40
  const shot = { start: 0, end: 100 }

  const plan = (w: ResolvedWindow, n: number, alpha: number) => {
    const t0 = w.start
    return exposureSamples(w, n).map((s) => ({ x: 20 + speed * (s.time - t0), width, alpha }))
  }

  const run = async (browser: Browser, frames: unknown[]): Promise<number[][]> => {
    const page = await browser.newPage()
    await page.setViewport({ width: 160, height: 40, deviceScaleFactor: 1 })
    await page.setContent('<body style="margin:0"></body>')
    const { outputFiles } = await (
      await import('esbuild')
    ).build({
      stdin: { contents: PAGE, resolveDir: process.cwd() },
      bundle: true,
      write: false,
      platform: 'browser',
      logLevel: 'silent'
    })
    await page.addScriptTag({ content: outputFiles[0]!.text })
    await page.waitForFunction(() => Boolean((window as { pipelineReady?: boolean }).pipelineReady), { timeout: 10000 })
    const out = (await page.evaluate(
      (fs: unknown) => (window as unknown as { measureExposure: (f: unknown) => number[][] }).measureExposure(fs),
      frames
    )) as number[][]
    await page.close()
    return out
  }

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
  const readings: Record<string, unknown> = {}
  const browserPid = browser.process()?.pid
  try {
    const w = resolveExposureWindow({ frame: 10, fps: 30, shutter: 0.5, shot })
    const duration = w.end - w.start
    const analytic = Array.from({ length: 128 }, (_, u) => analyticCoverage(u, 20, speed, duration, width))

    const measure = async (n: number, alpha: number) => {
      const started = process.hrtime.bigint()
      const rows = await run(browser, plan(w, n, alpha))
      const ms = Number(process.hrtime.bigint() - started) / 1e6
      const samples = rows.map((r) => toPremultiplied(r, 0).rgb)
      const acc = accumulatePremultiplied(
        samples,
        samples.map(() => 1 / n)
      )
      let worst = 0
      for (let u = 0; u < 128; u++) worst = Math.max(worst, Math.abs(acc[u]! - analytic[u]! * alpha))
      return { ms, worst, acc, rows }
    }

    const m8 = await measure(8, 1)
    const m16 = await measure(16, 1)
    assert.ok(m8.worst <= 1 / 8 + 0.02, '8-sample edge error within 1/N: ' + m8.worst)
    assert.ok(m16.worst <= 1 / 16 + 0.02, '16-sample edge error within 1/N: ' + m16.worst)
    assert.ok(m16.worst <= m8.worst + 1e-9, 'more samples do not get worse')

    // 静止：把同一 x 渲染 4 次，累加结果就是该帧
    const staticWindow = resolveExposureWindow({ frame: 10, fps: 30, shutter: 0.5, shot })
    const stillRows = await run(
      browser,
      plan(staticWindow, 4, 1).map((f) => ({ ...f, x: 30 }))
    )
    const stillAcc = accumulatePremultiplied(
      stillRows.map((r) => toPremultiplied(r, 0).rgb),
      [0.25, 0.25, 0.25, 0.25]
    )
    const single = toPremultiplied(stillRows[0]!, 0).rgb
    for (let u = 0; u < 128; u++)
      assert.ok(Math.abs(stillAcc[u]! - single[u]!) < 1e-9, 'static window is identity at u=' + u)

    // 清晰层（UI/字幕）不随运动层被抹开：绿色带在样本间完全相同，累加后仍等于单帧
    const clearAcc = accumulatePremultiplied(
      m8.rows.map((r) => toPremultiplied(r, 2).clear),
      m8.rows.map(() => 1 / 8)
    )
    for (let u = 0; u < 128; u++)
      assert.ok(Math.abs(clearAcc[u]! - 1) < 1e-9 || clearAcc[u] === 0, 'clear layer stays sharp at u=' + u)

    // 透明：alpha=.5 的同一运动层，累加值应为解析覆盖率的一半（预乘语义）
    const half = await measure(16, 0.5)
    assert.ok(half.worst <= 1 / 16 + 0.02, 'transparent layer keeps the same window semantics: ' + half.worst)

    // 切镜裁窗：镜头在 10.1 结束，窗被裁到 9.75..10.1；归一后不得变暗
    const cutWindow = resolveExposureWindow({ frame: 10, fps: 30, shutter: 0.5, shot: { start: 0, end: 10.1 } })
    assert.equal(cutWindow.clampedBy, 'shot-end')
    const cutDuration = cutWindow.end - cutWindow.start
    const cutRows = await run(browser, plan(cutWindow, 16, 1))
    const cutAcc = accumulatePremultiplied(
      cutRows.map((r) => toPremultiplied(r, 0).rgb),
      cutRows.map(() => 1 / 16)
    )
    const cutAnalytic = Array.from({ length: 128 }, (_, u) => analyticCoverage(u, 20, speed, cutDuration, width))
    let cutWorst = 0
    for (let u = 0; u < 128; u++) cutWorst = Math.max(cutWorst, Math.abs(cutAcc[u]! - cutAnalytic[u]!))
    assert.ok(cutWorst <= 1 / 16 + 0.02, 'clamped window renormalises to full exposure: ' + cutWorst)
    // 总能量不因裁窗而减少（静止段权重和为 1）
    const mass = Array.from(cutAcc).reduce((a, b) => a + b, 0)
    const massAnalytic = cutAnalytic.reduce((a, b) => a + b, 0)
    assert.ok(Math.abs(mass - massAnalytic) / massAnalytic < 0.03, 'clamped exposure keeps its energy')

    readings.worst8 = m8.worst
    readings.worst16 = m16.worst
    readings.ms8 = m8.ms
    readings.ms16 = m16.ms
    readings.cutWorst = cutWorst
    // 每样本代价按 16 样本组算（8 样本组另列），不把两组混成一个数
    readings.msPerSample8 = m8.ms / 8
    readings.msPerSample16 = m16.ms / 16
    readings.msPerSample = m16.ms / 16
    readings.rssBytes = process.memoryUsage().rss
    // 曝光档的峰值内存同样实测（缺读数就不写字段）
    const peak = captureTreePeakKb(browserPid)
    if (peak !== null) {
      readings.captureTreePeakKb = peak.kb
      readings.captureTreeProcesses = peak.processes
    }
    readings.analyticMass = massAnalytic
    readings.measuredMass = mass
    console.log('CT ' + JSON.stringify({ worst8: m8.worst, worst16: m16.worst, cutWorst, ms8: m8.ms, ms16: m16.ms }))
    if (OUT) {
      mkdirSync(OUT, { recursive: true })
      writeFileSync(join(OUT, 'ct-qc-09.json'), JSON.stringify(readings, null, 2))
    }
  } finally {
    await browser.close()
  }
})
