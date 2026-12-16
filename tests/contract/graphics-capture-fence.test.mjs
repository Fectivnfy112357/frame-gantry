import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { homedir } from 'node:os'
import { join, resolve } from 'node:path'
import test from 'node:test'
import { pathToFileURL } from 'node:url'
import puppeteer from 'puppeteer-core'
import { compileAssembly, loadTheme } from '@framegantry/sdk'
import { EXPECTED_GL_FLAGS, findCaptureBrowser } from '../../packages/engine/runtime/src/render-env.ts'

test('真实 Three 帧区分提交、围栏可观察完成和 CPU 可读，重复帧结果一致', { timeout: 45000 }, async (t) => {
  const root = process.cwd()
  mkdirSync(resolve('out'), { recursive: true })
  const base = mkdtempSync(resolve('out', 'graphics-capture-fence-'))
  const executablePath = findCaptureBrowser(process.env, homedir())
  assert.ok(executablePath)
  const doc = {
    assemblyVersion: 'qpa/1.1.0',
    composition: { id: 'fence', width: 320, height: 180, fps: 24, durationFrames: 24, seed: 4 },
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
  try {
    const page = await browser.newPage()
    await page.setViewport({ width: 320, height: 180 })
    await page.goto(pathToFileURL(artifact.entry).href)
    const rows = await page.evaluate(async () => {
      await window.__ready
      const canvas = document.querySelector('canvas[data-instance="subject"]')
      const gl = canvas?.getContext('webgl2')
      if (!gl || !gl.getContextAttributes()?.preserveDrawingBuffer) throw new Error('expected preserved WebGL2 canvas')
      const identity = gl.getExtension('WEBGL_debug_renderer_info')
      const renderer = gl.getParameter(identity?.UNMASKED_RENDERER_WEBGL ?? gl.RENDERER)
      const size = gl.drawingBufferWidth * gl.drawingBufferHeight * 4
      const pixels = new Uint8Array(size)
      const rows = []
      for (const frame of [6, 12, 6]) {
        const before = window.__renderSdk.renderCounts.subject
        const started = performance.now()
        window.__timelines.fence.time(frame / 24)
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
            pixels: Array.from(pixels)
          })
        } finally {
          gl.deleteSync(fence)
        }
      }
      return rows
    })
    const evidence = rows.map(({ pixels, before, after, nonuniform, ...timing }) => {
      assert.ok(after > before && nonuniform, 'must observe an actual draw and a nonuniform CPU-readable image')
      assert.ok(
        timing.started <= timing.submitted &&
          timing.submitted <= timing.completed &&
          timing.completed <= timing.cpuReadable
      )
      return { ...timing, bytes: pixels.length, sha256: createHash('sha256').update(Buffer.from(pixels)).digest('hex') }
    })
    if (hardwareProbe)
      for (const { renderer } of evidence)
        assert.doesNotMatch(renderer, /SwiftShader|llvmpipe|softpipe|software rasterizer|basic render/i)
    assert.notEqual(evidence[0].sha256, evidence[1].sha256)
    assert.equal(evidence[0].sha256, evidence[2].sha256)
    t.diagnostic(JSON.stringify(evidence))
  } finally {
    await browser.close()
  }
})
