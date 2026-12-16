import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, readdirSync, readFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join, resolve } from 'node:path'
import test from 'node:test'
import { pathToFileURL } from 'node:url'
import puppeteer from 'puppeteer-core'
import { compileAssembly, loadTheme } from '@framegantry/sdk'
import { EXPECTED_GL_FLAGS, findCaptureBrowser } from '../../packages/engine/runtime/src/render-env.ts'

// Reproduce the hardware workload with FRAMEGANTRY_FENCE_HARDWARE=1
// FRAMEGANTRY_FENCE_4K=1 node --test tests/contract/graphics-capture-fence.test.mjs.
// Optional Linux driver observation: sum distinct DRM clients belonging only to
// the launched browser's GPU process. Resident and total are different metrics.
function drmMemoryOfBrowser(rootPid) {
  const safely = (read, fallback) => {
    try {
      return read()
    } catch {
      return fallback
    }
  }
  const clients = new Map()
  for (const entry of safely(() => readdirSync('/proc'), [])) {
    if (!/^\d+$/.test(entry)) continue
    const processPath = '/proc/' + entry
    const command = safely(() => readFileSync(processPath + '/cmdline', 'utf8'), '')
    if (!/(?:^|[\s\0])--type=gpu-process(?:[\s\0]|$)/.test(command)) continue
    const visited = new Set()
    let parent = Number(entry)
    while (parent > 1 && parent !== rootPid && !visited.has(parent)) {
      visited.add(parent)
      const status = safely(() => readFileSync('/proc/' + parent + '/status', 'utf8'), '')
      parent = Number(/^PPid:\s+(\d+)$/m.exec(status)?.[1] ?? 0)
    }
    if (parent !== rootPid) continue
    for (const fd of safely(() => readdirSync(processPath + '/fdinfo'), [])) {
      const info = safely(() => readFileSync(processPath + '/fdinfo/' + fd, 'utf8'), '')
      const id = /^drm-client-id:\s+(\d+)$/m.exec(info)?.[1]
      const device = /^drm-pdev:\s+(\S+)$/m.exec(info)?.[1]
      if (id === undefined || device === undefined) continue
      const metrics = Object.fromEntries(
        Array.from(
          info.matchAll(/^(drm-(?:total|resident|shared|active|purgeable)-[^:\s]+):\s+(\d+)\s+(KiB|MiB|B)$/gm),
          ([, key, value, unit]) => [key, Number(value) * { B: 1, KiB: 1024, MiB: 1048576 }[unit]]
        )
      )
      if (Object.keys(metrics).length) clients.set(device + '/' + id, metrics)
    }
  }
  const bytes = {}
  for (const metrics of clients.values())
    for (const [name, value] of Object.entries(metrics)) bytes[name] = (bytes[name] ?? 0) + value
  return { clients: clients.size, bytes }
}

test('真实 Three 帧区分提交、围栏可观察完成和 CPU 可读，重复帧结果一致', { timeout: 45000 }, async (t) => {
  const root = process.cwd()
  mkdirSync(resolve('out'), { recursive: true })
  const base = mkdtempSync(resolve('out', 'graphics-capture-fence-'))
  const executablePath = findCaptureBrowser(process.env, homedir())
  assert.ok(executablePath)
  const largeProbe = process.env.FRAMEGANTRY_FENCE_4K === '1'
  const [width, height] = largeProbe ? [3840, 2160] : [320, 180]
  const doc = {
    assemblyVersion: 'qpa/1.1.0',
    composition: { id: 'fence', width, height, fps: 24, durationFrames: 24, seed: 4 },
    theme: { base: 'dark-grid' },
    components: [
      {
        path: 'subject',
        stage: 'three',
        component: { id: 'shot.scene-gorge', version: '1.0.0' },
        solve: { level: 'L1', errorBound: 0.01 }
      }
    ]
  }
  const { artifact } = await compileAssembly(doc, {
    root,
    outDir: base,
    packagedComponentRoot: join(root, 'components'),
    toolchainRoot: root,
    theme: loadTheme(root, doc.theme.base, root),
    themeId: doc.theme.base
  })
  const hardwareProbe = process.env.FRAMEGANTRY_FENCE_HARDWARE === '1'
  const browser = await puppeteer.launch({
    executablePath,
    args: ['--no-sandbox', '--allow-file-access-from-files', ...(hardwareProbe ? EXPECTED_GL_FLAGS : [])]
  })
  let memoryPoll
  const memory = []
  if (hardwareProbe && process.platform === 'linux') {
    const rootPid = browser.process()?.pid
    if (rootPid) {
      const poll = () => memory.push({ atMs: performance.now(), ...drmMemoryOfBrowser(rootPid) })
      poll()
      memoryPoll = setInterval(poll, 20)
    }
  }
  try {
    const page = await browser.newPage()
    await page.setViewport({ width, height })
    const coldNavigationStarted = performance.now()
    await page.goto(pathToFileURL(artifact.entry).href)
    await page.evaluate(() => window.__ready)
    const coldPageReadyMs = performance.now() - coldNavigationStarted
    const rows = await page.evaluate(async () => {
      await window.__ready
      const canvas = document.querySelector('canvas[data-instance="subject"]')
      const gl = canvas?.getContext('webgl2')
      if (!gl || !gl.getContextAttributes()?.preserveDrawingBuffer) throw new Error('expected preserved WebGL2 canvas')
      const identity = gl.getExtension('WEBGL_debug_renderer_info')
      const renderer = gl.getParameter(identity?.UNMASKED_RENDERER_WEBGL ?? gl.RENDERER)
      const size = gl.drawingBufferWidth * gl.drawingBufferHeight * 4
      const pixels = new Uint8Array(size)
      const timer = gl.getExtension('EXT_disjoint_timer_query_webgl2')
      const rows = []
      for (const frame of [6, 12, 6]) {
        const before = window.__renderSdk.renderCounts.subject
        const started = performance.now()
        const query = timer && gl.createQuery()
        if (query) gl.beginQuery(timer.TIME_ELAPSED_EXT, query)
        try {
          window.__timelines.fence.time(frame / 24)
        } finally {
          if (query) gl.endQuery(timer.TIME_ELAPSED_EXT)
        }
        const after = window.__renderSdk.renderCounts.subject
        const fence = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0)
        if (!fence) throw new Error('could not queue WebGL2 fence')
        try {
          gl.flush()
          const submitted = performance.now()
          let polls = 0
          for (;;) {
            // Browser forbids blocking here. Count elapsed polling separately from submission.
            const status = gl.clientWaitSync(fence, 0, 0)
            polls++
            if (status === gl.CONDITION_SATISFIED || status === gl.ALREADY_SIGNALED) break
            if (status !== gl.TIMEOUT_EXPIRED || performance.now() - submitted >= 10000)
              throw new Error('WebGL2 fence did not signal: ' + status)
            await new Promise((resolve) => setTimeout(resolve, 1))
          }
          const completed = performance.now()
          gl.bindFramebuffer(gl.READ_FRAMEBUFFER, null)
          gl.readPixels(0, 0, gl.drawingBufferWidth, gl.drawingBufferHeight, gl.RGBA, gl.UNSIGNED_BYTE, pixels)
          const cpuReadable = performance.now()
          if (gl.isContextLost() || gl.getError() !== gl.NO_ERROR) throw new Error('WebGL2 readback failed')
          if (window.__renderSdk.renderCounts.subject !== after) throw new Error('frame changed before readback')
          const nonuniform = pixels.some((value, i) => i >= 4 && i % 4 !== 3 && value !== pixels[i % 4])
          let gpuMs = null
          let gpuTimer = timer ? 'unavailable' : 'unsupported'
          if (query) {
            // A fence confirms prior commands, not necessarily that the driver
            // has made the query result visible. Never substitute wall time.
            const deadline = performance.now() + 1000
            while (
              !gl.getQueryParameter(query, gl.QUERY_RESULT_AVAILABLE) &&
              !gl.getParameter(timer.GPU_DISJOINT_EXT) &&
              performance.now() < deadline
            )
              await new Promise((resolve) => setTimeout(resolve, 1))
            if (gl.getParameter(timer.GPU_DISJOINT_EXT)) gpuTimer = 'disjoint'
            else if (gl.getQueryParameter(query, gl.QUERY_RESULT_AVAILABLE)) {
              const elapsed = gl.getQueryParameter(query, gl.QUERY_RESULT)
              if (gl.getParameter(timer.GPU_DISJOINT_EXT)) gpuTimer = 'disjoint'
              else {
                gpuMs = elapsed / 1e6
                gpuTimer = 'observed'
              }
            }
          }
          const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', pixels))
          rows.push({
            frame,
            before,
            after,
            started,
            submitted,
            completed,
            cpuReadable,
            polls,
            renderer,
            nonuniform,
            bytes: pixels.byteLength,
            sha256: Array.from(hash, (byte) => byte.toString(16).padStart(2, '0')).join(''),
            gpuMs,
            gpuTimer
          })
        } finally {
          gl.deleteSync(fence)
          if (query) gl.deleteQuery(query)
        }
      }
      return rows
    })
    const evidence = rows.map(({ before, after, nonuniform, ...timing }) => {
      assert.ok(after > before && nonuniform, 'must observe an actual draw and a nonuniform CPU-readable image')
      assert.ok(
        timing.started <= timing.submitted &&
          timing.submitted <= timing.completed &&
          timing.completed <= timing.cpuReadable
      )
      assert.ok(timing.gpuMs === null || (Number.isFinite(timing.gpuMs) && timing.gpuMs >= 0))
      return timing
    })
    if (hardwareProbe)
      for (const { renderer } of evidence)
        assert.doesNotMatch(renderer, /SwiftShader|llvmpipe|softpipe|software rasterizer|basic render/i)
    assert.notEqual(evidence[0].sha256, evidence[1].sha256)
    assert.equal(evidence[0].sha256, evidence[2].sha256)
    const observedPeakBytes = {}
    const validMemorySamples = memory.filter((sample) => sample.clients > 0)
    for (const sample of validMemorySamples)
      for (const [metric, bytes] of Object.entries(sample.bytes))
        observedPeakBytes[metric] = Math.max(observedPeakBytes[metric] ?? 0, bytes)
    t.diagnostic(
      JSON.stringify({
        width,
        height,
        coldPageReadyMs,
        draws: evidence,
        drm: {
          periodMs: 20,
          attemptedSamples: memory.length,
          samplesWithCounters: validMemorySamples.length,
          observedPeakBytes
        }
      })
    )
  } finally {
    if (memoryPoll) clearInterval(memoryPoll)
    await browser.close()
  }
})
