import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, mkdirSync, mkdtempSync } from 'node:fs'
import { join } from 'node:path'
import { PNG } from 'pngjs'
import { queryArchivedRay } from '@framegantry/runtime'
import { capture, declare, theme } from '../fixtures/world-views/project.mjs'

function project(shadow, mode) {
  const toolchainRoot = process.cwd()
  const base = join(toolchainRoot, 'out/scene')
  mkdirSync(base, { recursive: true })
  const root = mkdtempSync(join(base, 'fold-'))
  const component = declare(
    root,
    mode ? 'mast' : 'fold',
    true,
    [
      { name: 'shadow', type: 'enum', enum: ['yes', 'no'] },
      ...(mode ? [{ name: 'mode', type: 'enum', enum: ['full', 'lod', 'reverse'] }] : [])
    ],
    {}
  )
  const assembly = {
    assemblyVersion: 'qpa/1.1.0',
    composition: { id: 'panel', width: 320, height: 180, fps: 24, durationFrames: 24, seed: 44 },
    theme: { base: theme.id },
    components: [
      {
        path: 'fold',
        stage: 'three',
        component,
        startFrame: 0,
        durationFrames: 24,
        rect: { x: 0, y: 0, w: 320, h: 180 },
        slots: { shadow, ...(mode ? { mode } : {}) }
      }
    ]
  }
  const world = {
    id: 'fold',
    surfaces: [],
    sources: [
      {
        object: 'board',
        producer: { instance: 'fold', key: 'path' },
        readers: [{ instance: 'fold', key: 'pose' }],
        stepsPerSecond: 120,
        sourceSeconds: [0, 1],
        surfaceIds: [],
        requireReplay: ['time', 'state', 'events']
      }
    ],
    plays: [
      {
        object: 'board',
        clip: 'hinge',
        playbackId: 'once',
        segments: [{ outputFrames: [0, 24], sourceStartSeconds: 0, rate: 1 }]
      }
    ]
  }
  return { root, toolchainRoot, assembly, world, theme }
}

test('弯曲桅杆实帧按形变支撑和附着，跨块密度散布、重排和视点越级不改变源面或阴影', async (t) => {
  const sets = []
  for (const [mode, shadow] of [
    ['full', 'yes'],
    ['lod', 'yes'],
    ['reverse', 'yes'],
    ['full', 'no']
  ]) {
    const run = await capture(project(shadow, mode), 0, 12)
    t.diagnostic(run.outDir)
    sets.push(run.read().samples)
  }
  const [full, lod, reverse, lit] = sets
  const frame = (s) => PNG.sync.read(readFileSync(s.evidence.image.path))
  const scale = 90 / Math.tan(Math.PI / 8)
  let switched = 0
  for (let f = 0; f <= 12; f++) {
    const bend = f / 12
    const x = 0.9 * bend * 0.75 ** 2
    const distance = 4 + 20 * (1 - Math.abs(f - 6) / 6)
    const [ray] = full[f].rays
    assert.ok(Math.abs(ray.hits[0].worldPoint[0] - x) < 1e-7)
    assert.deepEqual(ray.hits, lod[f].rays[0].hits)
    assert.equal(lod[f].evidence.image.sha256, reverse[f].evidence.image.sha256)
    const a = frame(full[f]),
      b = frame(lod[f]),
      c = frame(lit[f])
    const sx = Math.floor(160 + ((x - 0.75) * scale) / (distance + 1.25))
    const sy = Math.floor(90 - (0.5 * scale) / (distance + 1.25))
    const index = 4 * (320 * sy + sx)
    assert.ok(a.data[index] < c.data[index], JSON.stringify([f, sx, sy, a.data[index], c.data[index]]))
    const marker = [160 + (x * scale) / (distance - 0.12), 90 - (0.5 * scale) / (distance - 0.12)]
    const center = (Math.floor(marker[1]) * 320 + Math.floor(marker[0])) * 4
    assert.ok(a.data[center + 1] > a.data[center])
    let changed = 0
    for (let i = 0; i < a.data.length; i += 4)
      if ([0, 1, 2].some((k) => a.data[i + k] !== b.data[i + k])) {
        const px = ((i / 4) % 320) + 0.5,
          py = Math.floor(i / 1280) + 0.5
        assert.ok(Math.hypot(px - marker[0], py - marker[1]) <= (0.12 * scale) / (distance - 0.24) + 1.5)
        changed++
      }
    if (f === 0 || f === 12) assert.equal(changed, 0)
    if (changed) switched++
  }
  assert.ok(switched > 0)
  const direct = await capture(project('yes', 'lod'), 6, 6)
  assert.equal(direct.read().samples[0].evidence.image.sha256, lod[6].evidence.image.sha256)
})

test('两骨折板逐帧对照铰链解析角度、实际轮廓、背墙投影和页面卸载后的形变射线', async (t) => {
  const run = await capture(project('yes'), 0, 12)
  t.diagnostic(run.outDir)
  const reference = await capture(project('no'), 0, 12)
  t.diagnostic(reference.outDir)
  const pixel = (image, x) => [...image.data.subarray(4 * (90 * 320 + x), 4 * (90 * 320 + x + 1))]
  const scale = 90 / Math.tan(Math.PI / 8)
  const control = reference.read().samples
  const samples = run.read().samples
  const positions = new Set(),
    indices = new Set()
  for (const sample of samples) {
    const { frame } = sample
    const [ray] = sample.rays
    const [surface] = ray.surfaces
    positions.add(surface.position.sha256)
    indices.add(surface.index.sha256)
    assert.equal(surface.mode, 'deformed')
    const angle = (frame * Math.PI) / 36
    assert.ok(Math.abs(ray.hits[0].distance - 4 - 0.25 * Math.tan(angle)) < 1e-6)
    const image = PNG.sync.read(readFileSync(sample.evidence.image.path))
    const clear = PNG.sync.read(readFileSync(control[frame].evidence.image.path))
    const end = 160 + (scale * Math.cos(angle)) / (4 + Math.sin(angle))
    const ink = ([r, g, b]) => r > 130 && g > 90 && b < 115
    assert.ok(ink(pixel(image, Math.floor(end) - 2)))
    assert.ok(!ink(pixel(image, Math.ceil(end) + 2)))
    const shade = Math.floor(160 - (1.5 * scale) / 5.25)
    assert.ok(
      pixel(image, shade)[0] < pixel(clear, shade)[0],
      JSON.stringify([frame, pixel(image, shade), pixel(clear, shade)])
    )
    assert.deepEqual(pixel(image, 30), pixel(clear, 30))
    if (frame % 6 === 0) {
      const moved = await queryArchivedRay(run.outDir, {
        runId: run.result.runId,
        rayKey: ray.rayKey,
        request: { origin: [0.4, 0, 4], direction: [0, 0, -1], maxDistance: 6 }
      })
      assert.ok(Math.abs(moved.hits[0].distance - 4 - 0.4 * Math.tan(angle)) < 1e-6)
    }
  }
  assert.equal(indices.size, 1)
  assert.equal(positions.size, 13)
})
