import assert from 'node:assert/strict'
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { buildHyperframesArgv, compileAssembly, loadTheme, renderArtifact } from '@framegantry/sdk'
import puppeteer from 'puppeteer-core'

const safely = (read, fallback) => {
  try {
    return read()
  } catch {
    return fallback
  }
}
// Kernel observations, not inferred from texture dimensions. DRM FDs are
// deduped by hardware device and client; process RSS sums may double count.
function processTreeMemory(rootPid) {
  const processes = new Map()
  for (const entry of readdirSync('/proc').filter((name) => /^\d+$/.test(name))) {
    const at = '/proc/' + entry
    const status = safely(() => readFileSync(at + '/status', 'utf8'), '')
    if (status)
      processes.set(Number(entry), {
        at,
        parent: Number(/^PPid:\s+(\d+)$/m.exec(status)?.[1] ?? 0),
        rss: Number(/^VmRSS:\s+(\d+)\s+kB$/m.exec(status)?.[1] ?? 0)
      })
  }
  const owned = (pid) => {
    while (pid > 1) {
      if (pid === rootPid) return true
      pid = processes.get(pid)?.parent ?? 0
    }
    return false
  }
  const clients = new Map()
  let rssKiB = 0
  let pssKiB = 0
  let pssObserved = 0
  let count = 0
  for (const [pid, row] of processes) {
    if (!owned(pid)) continue
    count++
    rssKiB += row.rss
    const pss = /^Pss:\s+(\d+)\s+kB$/m.exec(safely(() => readFileSync(row.at + '/smaps_rollup', 'utf8'), ''))
    if (pss) {
      pssKiB += Number(pss[1])
      pssObserved++
    }
    const command = safely(() => readFileSync(row.at + '/cmdline', 'utf8'), '')
    if (!/(?:^|[\s\0])--type=gpu-process(?:[\s\0]|$)/.test(command)) continue
    for (const fd of safely(() => readdirSync(row.at + '/fdinfo'), [])) {
      const info = safely(() => readFileSync(row.at + '/fdinfo/' + fd, 'utf8'), '')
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
  const drm = {}
  for (const metrics of clients.values())
    for (const [name, value] of Object.entries(metrics)) drm[name] = (drm[name] ?? 0) + value
  return {
    rssKiB,
    pssKiB: pssObserved === count && count ? pssKiB : null,
    pssObserved,
    count,
    clients: clients.size,
    drm
  }
}

const width = 3840,
  height = 2160,
  fps = 24
const root = process.cwd()
const outDir = join(root, 'out', 'graphics-residency')
mkdirSync(outDir, { recursive: true })
const themeId = 'dark-grid'
const views = ['left', 'right']
const scene = {
  assemblyVersion: 'qpa/1.1.0',
  composition: { id: 'dual-residency', width, height, fps, durationFrames: 24, seed: 4 },
  theme: { base: themeId },
  components: views.map((path, index) => ({
    path,
    stage: 'three',
    component: { id: 'shot.scene-gorge', version: '1.0.0' },
    solve: { level: 'L1', errorBound: 0.01 },
    // Independent phases yield different actual sampled cameras.
    startFrame: index,
    durationFrames: 24 - index,
    rect: { x: (index * width) / 2, y: 0, w: width / 2, h: height }
  }))
}
const { artifact } = await compileAssembly(scene, { root, outDir, themeId, theme: loadTheme(root, themeId) })
const browser = await puppeteer.launch({
  executablePath: process.env.FRAMEGANTRY_CONTACT_CHROME,
  args: ['--no-sandbox', '--allow-file-access-from-files', '--use-gl=angle', '--use-angle=gl-egl']
})
const rootPid = browser.process()?.pid
assert.ok(rootPid)
const observations = []
let phase = 'idle'
const sample = () => observations.push({ phase, atMs: performance.now(), ...processTreeMemory(rootPid) })
sample()
const interval = setInterval(sample, 35)
try {
  const page = await browser.newPage()
  const errors = []
  page.on('pageerror', (error) => errors.push(String(error)))
  await page.setViewport({ width, height })
  phase = 'prepare-two-real-views'
  await page.goto(pathToFileURL(artifact.entry).href)
  await page.evaluate(async () => {
    await window.__ready
    if (!window.__renderSdk.ready?.ok) throw Error('not ready')
  })
  phase = 'simultaneous-gpu-targets-and-readback'
  sample()
  const result = await page.evaluate(async (views) => {
    const open = views.map((id) => {
      const canvas = document.querySelector('canvas[data-instance="' + id + '"]')
      const gl = canvas?.getContext('webgl2')
      if (!gl?.getContextAttributes()?.preserveDrawingBuffer) throw Error('missing actual visible canvas')
      const info = gl.getExtension('WEBGL_debug_renderer_info')
      const renderer = gl.getParameter(info?.UNMASKED_RENDERER_WEBGL ?? gl.RENDERER)
      const dimensions = [gl.drawingBufferWidth, gl.drawingBufferHeight]
      return { id, gl, renderer, dimensions }
    })
    const proof = []
    // Read both hardware contexts while both native reflected targets stay
    // live on the same page. Retain one preceding CPU readback per view as a
    // workload input; these are NOT production GPU temporal-history textures.
    let preceding = null
    for (const frame of [6, 12, 6]) {
      const begin = performance.now()
      window.__timelines['dual-residency'].time(frame / 24)
      const fences = open.map(({ gl }) => {
        const fence = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0)
        if (!fence) throw Error('missing GPU fence')
        gl.flush()
        return fence
      })
      const submitted = performance.now()
      const timings = await Promise.all(
        open.map(async ({ gl }, i) => {
          const fence = fences[i]
          try {
            for (;;) {
              const status = gl.clientWaitSync(fence, 0, 0)
              if (status === gl.CONDITION_SATISFIED || status === gl.ALREADY_SIGNALED)
                return performance.now() - submitted
              if (status !== gl.TIMEOUT_EXPIRED || performance.now() - submitted > 10_000)
                throw Error('GPU fence did not signal')
              await new Promise((resolve) => setTimeout(resolve, 1))
            }
          } finally {
            gl.deleteSync(fence)
          }
        })
      )
      const current = open.map(({ gl, dimensions }) => {
        const rgba = new Uint8Array(dimensions[0] * dimensions[1] * 4)
        gl.bindFramebuffer(gl.READ_FRAMEBUFFER, null)
        gl.readPixels(0, 0, dimensions[0], dimensions[1], gl.RGBA, gl.UNSIGNED_BYTE, rgba)
        if (
          gl.isContextLost() ||
          gl.getError() !== gl.NO_ERROR ||
          !rgba.some((c, i) => i >= 4 && i % 4 !== 3 && c !== rgba[i % 4])
        )
          throw Error('invalid actual readback')
        return rgba
      })
      const readable = performance.now()
      const sha = async (bytes) =>
        Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes)), (c) =>
          c.toString(16).padStart(2, '0')
        ).join('')
      const aggregate = [...current, ...(preceding ?? [])]
      const hashes = await Promise.all(current.map(sha))
      // One polling interval must encompass the peak logical hold-open set.
      await new Promise((resolve) => setTimeout(resolve, 180))
      const proofOfResidence = aggregate.reduce((a, b) => a + b.byteLength + b[0], 0)
      proof.push({
        frame,
        hashes,
        renderCounts: { ...window.__renderSdk.renderCounts },
        submitWallMs: submitted - begin,
        gpuFenceObservedAfterSubmitMs: timings,
        cpuReadableAfterSubmitMs: readable - submitted,
        readbackAndPrecedingBytes: aggregate.reduce((a, b) => a + b.byteLength, 0),
        proofOfResidence
      })
      preceding = current
    }
    return { views: open.map(({ id, renderer, dimensions }) => ({ id, renderer, dimensions })), proof }
  }, views)
  sample()
  assert.deepEqual(errors, [])
  assert.deepEqual(
    result.views.map(({ dimensions }) => dimensions),
    [
      [3840, 2160],
      [3840, 2160]
    ]
  )
  assert.ok(
    result.views.every(
      ({ renderer }) => renderer && !/swiftshader|llvmpipe|softpipe|software rasterizer/i.test(renderer)
    )
  )
  const [first, second, repeat] = result.proof
  assert.notEqual(first.hashes[0], first.hashes[1])
  assert.deepEqual(first.hashes, repeat.hashes)
  assert.notDeepEqual(first.hashes, second.hashes)
  const peaks = (rows) => {
    const peak = (values) => Math.max(...values)
    const pss = rows.map(({ pssKiB }) => pssKiB).filter((v) => v !== null)
    const dram = {}
    for (const row of rows)
      for (const [key, value] of Object.entries(row.drm)) dram[key] = Math.max(value, dram[key] ?? 0)
    return {
      samples: rows.length,
      rssKiB: peak(rows.map(({ rssKiB }) => rssKiB)),
      totalTreePssKiB: pss.length ? peak(pss) : null,
      distinctGpuDrmClients: peak(rows.map(({ clients }) => clients)),
      drmFieldPeaksBytes: dram
    }
  }
  const peak = peaks(observations.filter(({ phase }) => phase === 'simultaneous-gpu-targets-and-readback'))
  const summary = {
    ...result,
    baseline: peaks(observations.filter(({ phase }) => phase === 'idle')),
    composite4KOnDeviceAndReadbackPeak: peak,
    observations: observations.length,
    graphics: {
      // capacity calculations are NOT the measured device/CPU values
      full4KRgba16fBytes: width * height * 8,
      twoFullViewHalfScaleReflectionRgba16fBytes: 2 * 1920 * 1080 * 8,
      crossFrameProductionGpuTemporalHistory: 'not present in this supported path',
      precedingCpuReadback: 'harness integration workload, not production temporal cache'
    }
  }
  writeFileSync(join(outDir, 'measurements.json'), JSON.stringify({ ...summary, observations }, null, 2))
  console.log(JSON.stringify(summary))
  assert.ok(
    peak.distinctGpuDrmClients && Object.keys(peak.drmFieldPeaksBytes).length,
    'driver did not supply device allocation/residency counters'
  )
} finally {
  clearInterval(interval)
  await browser.close()
}

// A second, real SDK export: measure simultaneous production shutter
// storage and hardware capture, not the deliberately retained manual
// readback above. The CPU accumulator exists during the second GPU sample.
const exposureDoc = {
  ...scene,
  composition: { ...scene.composition, id: 'dual-shutter-residency', durationFrames: 5 },
  theme: { base: 'light-editorial' },
  components: scene.components.map(({ path, stage, rect }) => ({
    path,
    stage,
    rect,
    component: { id: 'shot.orbit', version: '1.0.0' }
  }))
}
const exposed = join(outDir, 'production-shutter')
const exposureCompiled = await compileAssembly(exposureDoc, {
  root,
  outDir: exposed,
  subframe: true,
  themeId: exposureDoc.theme.base,
  theme: loadTheme(root, exposureDoc.theme.base)
})
const framesDir = join(exposed, 'frames')
const workers = 2
const exposureMemory = []
const watchExposure = setInterval(
  () =>
    exposureMemory.push({
      atMs: performance.now(),
      nodeArrayBuffers: process.memoryUsage().arrayBuffers,
      ...processTreeMemory(process.pid)
    }),
  25
)
try {
  const captured = await renderArtifact(exposureCompiled.artifact, exposureCompiled.plan, {
    root,
    outDir: exposed,
    framesDir,
    workers,
    envDrift: true,
    argv: buildHyperframesArgv({
      compositionFile: exposureCompiled.artifact.entry,
      outDir: framesDir,
      fps,
      compositionWidth: width,
      compositionHeight: height,
      workers,
      envDrift: true,
      range: { startFrame: 2, endFrame: 2 }
    }),
    segments: [{ index: 0, start: 2, end: 2, frames: 1 }],
    exposure: { authorized: true, samples: 2, shutter: 0.5, shot: { start: 0, end: 4 } }
  })
  assert.ok(captured.exposure?.dir)
  const proof = JSON.parse(readFileSync(join(captured.exposure.dir, 'exposure-execution.json'), 'utf8'))
  assert.equal(proof.lanes, 2)
  assert.equal(proof.inFlightSamples, 1)
  assert.equal(proof.reductionStorageBytes, width * height * (4 * 8 + 4))
  const marker = '__renderSdk:exposure-readback '
  const logs = readdirSync(captured.exposure.dir).filter((f) => f.endsWith('.log'))
  const gpuWork = logs.flatMap((filename) =>
    readFileSync(join(captured.exposure.dir, filename), 'utf8')
      .split('\n')
      .filter((line) => line.includes(marker))
      .map((line) => JSON.parse(line.slice(line.indexOf(marker) + marker.length)))
  )
  assert.ok(gpuWork.length >= 2 && gpuWork.every((row) => row.readableMs >= row.deviceReadyMs))
  const simultaneous = exposureMemory.filter(
    (row) => row.clients > 0 && row.nodeArrayBuffers >= proof.reductionStorageBytes
  )
  assert.ok(simultaneous.length, 'must observe nonzero production buffer and assigned GPU client in the same sample')
  const rm = (key) => Math.max(...simultaneous.map((row) => row.drm[key] ?? 0))
  const summary = {
    scope: 'two simultaneous production 4K viewport draws, two shutter samples, two real CPU row lanes',
    productionShutter: proof,
    gpuWork,
    overlapSamples: simultaneous.length,
    nodeObservedArrayBuffersBytes: Math.max(...simultaneous.map((row) => row.nodeArrayBuffers)),
    sceneProcessTreeRssPeakKiB: Math.max(...simultaneous.map((row) => row.rssKiB)),
    sceneProcessTreePssPeakKiB: Math.max(...simultaneous.map((row) => row.pssKiB ?? 0)) || null,
    distinctDrmClients: Math.max(...simultaneous.map((row) => row.clients)),
    drmResidentSystemBytes: rm('drm-resident-system0'),
    crossFrameProductionGpuTemporalHistory: 'unallocated; no temporal consumer in this path'
  }
  writeFileSync(
    join(exposed, 'measured-residency.json'),
    JSON.stringify({ ...summary, observations: exposureMemory }, null, 2)
  )
  console.log(JSON.stringify(summary))
} finally {
  clearInterval(watchExposure)
}
