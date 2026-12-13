import { fileURLToPath } from 'node:url'
import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { PNG } from 'pngjs'
import { mux, probeMedia } from '@framegantry/postprocess'
import { mediaIntegrityGate } from '@framegantry/gates/post/media-integrity'

import { DEFAULT_THRESHOLDS } from '@framegantry/schema'

const root = fileURLToPath(new URL('../../', import.meta.url))

function makeFrames(dir: string, n: number) {
  rmSync(dir, { recursive: true, force: true })
  mkdirSync(dir, { recursive: true })
  const png = new PNG({ width: 8, height: 8 })
  for (let f = 0; f < n; f++) {
    for (let i = 0; i < png.data.length; i += 4) {
      png.data[i] = 20 + f
      png.data[i + 1] = 30
      png.data[i + 2] = 40
      png.data[i + 3] = 255
    }
    writeFileSync(join(dir, 'frame_' + String(f + 1).padStart(6, '0') + '.png'), PNG.sync.write(png))
  }
}

/**
 * GT-G17-03（真实媒体）：同一批 24 帧以 30fps 封装，计划是 24fps → G17 必须因帧率不符阻断。
 * 这是「采集到了 avg_frame_rate 但没用上」那条缺口的端到端证据。
 */
test('GT-G17-03 真实媒体帧率不符 → G17/INT-FPS block', async () => {
  const framesDir = join(root, 'out/e2e/fps/frames')
  makeFrames(framesDir, 24)
  const outFile = join(root, 'out/e2e/fps/out-30fps.mp4')
  const encodeSpec: import('@framegantry/schema').EncodeSpec = {
    codec: 'h264',
    pix_fmt: 'yuv420p',
    colorPrimaries: 'bt709',
    colorTransfer: 'bt709',
    colorMatrix: 'bt709',
    streamLayout: 'video'
  }
  await mux({ framesDir, fps: 30, audio: null, encodeSpec, outFile })
  const probe = await probeMedia(outFile)
  const vs = mediaIntegrityGate.run({
    stage: 'P',
    plan: {
      planVersion: '0.2.0',
      sdkVersion: '0.1.0',
      fps: 24,
      compositionId: 'x',
      compositionWidth: 8,
      compositionHeight: 8,
      outputWidth: 8,
      outputHeight: 8,
      reproStrategy: 'self-compare',
      durationFrames: 24,
      seed: 7,
      components: [],
      cuts: [],
      expectedBlack: [],
      frameAttribution: { kind: 'ranges', ranges: [] },
      thresholds: DEFAULT_THRESHOLDS,
      assets: [],
      envRequirement: { requiresWebGL: false, requiresThree: false, requiresPixi: false, browserPathVar: 'none' },
      renderMode: 'standard',
      gates: [],
      encodeSpec,
      envDrift: false,
      roundingLog: []
    },
    project: {
      id: 'x',
      fps: 24,
      width: 8,
      height: 8,
      durationFrames: 24,
      seed: 7,
      renderMode: 'standard',
      theme: { base: 'dark-grid' },
      timeline: [],
      thresholds: DEFAULT_THRESHOLDS
    } as any,
    manifestSet: new Map(),
    root,
    workDir: outFile,
    overrides: { forced: [], waivers: [], envDrift: false },
    media: { path: outFile, probe, audio: null }
  } as never) as Array<{ ruleId: string; status: string }>
  const hit = vs.find((v) => v.ruleId === 'G17/INT-FPS')
  assert.ok(hit, JSON.stringify(vs))
  assert.equal(hit?.status, 'block')
})
