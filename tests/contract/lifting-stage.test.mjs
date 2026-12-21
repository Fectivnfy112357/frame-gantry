import test from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { PNG } from 'pngjs'
import { verifyDelivery, worldFrameVerdicts, worldMediaVerdicts } from '@framegantry/gates'
import { acceptDelivery } from '@framegantry/runtime'
import { capture, declare, theme } from '../fixtures/world-views/project.mjs'

function project(reverse) {
  const toolchainRoot = process.cwd()
  const base = join(toolchainRoot, 'out/world')
  mkdirSync(base, { recursive: true })
  const root = mkdtempSync(join(base, 'stage-'))
  const sign = reverse ? -1 : 1
  const width = reverse ? 256 : 320,
    height = reverse ? 212 : 180
  const sound = execFileSync('ffmpeg', [
    '-loglevel',
    'error',
    '-f',
    'lavfi',
    '-i',
    'sine=f=880:d=0.02:r=48000',
    '-f',
    'wav',
    'pipe:1'
  ])
  const stage = declare(
    root,
    'actor',
    true,
    [
      { name: 'path', type: 'series', maxItems: 8 },
      { name: 'wind', type: 'series', maxItems: 1 },
      { name: 'view', type: 'number', range: [-2, 2] }
    ],
    { outputs: { screen: { kind: 'screenProjection', objectIds: ['tip'] } } },
    { 'tone.wav': sound },
    new URL('../fixtures/lifting-stage/actor.ts', import.meta.url)
  )
  const mark = declare(root, 'mark', false, [], { inputs: { anchor: { kind: 'screenProjection', required: true } } })
  const keys = [
    [0, -1, 0],
    [6, -1, 0.25],
    [12, 0, 0.5],
    [15, 0.5, 1],
    [18, 1, 0.75],
    [24, 1, 1]
  ].map(([frame, x, y]) => ({ frame, position: [sign * x, y, 0] }))
  const wind = [
    {
      id: 'fan',
      origin: [0, 0, 0],
      basis: [
        [1, 0, 0],
        [0, 1, 0],
        [0, 0, 1]
      ],
      spacing: [1, 1, 1],
      size: [1, 1, 1],
      components: 3,
      unit: 'm/s',
      encoding: 'float32',
      space: 'world',
      outside: 'clamp',
      interpolation: 'linear',
      location: 'center',
      times: [0],
      values: [sign * 0.5, 0, 0]
    }
  ]
  const views = ['front', 'side']
  const components = views.flatMap((path, i) => {
    const rect = { x: i * width, y: 0, w: width, h: height }
    return [
      { component: stage, path, rect, stage: 'three', slots: { path: i ? [] : keys, view: i ? 1.5 * sign : 0, wind } },
      {
        component: mark,
        path: path + '-mark',
        rect,
        stage: 'dom',
        slots: {},
        resultRefs: { anchor: { instancePath: path, objectId: 'tip', resultName: 'screen' } }
      }
    ]
  })
  if (reverse) components.reverse()
  const assembly = {
    assemblyVersion: 'qpa/1.1.0',
    composition: { id: 'lift', width: 2 * width, height, fps: 24, durationFrames: 24, seed: 11 },
    theme: { base: theme.id },
    components
  }
  const world = {
    id: 'stage',
    surfaces: [
      { id: 'platform', min: [-2, -0.1, -1], max: [2, 0, 1], velocity: [0, 1, 0], support: true },
      { id: 'cue', min: [-0.5, -1, -1], max: [0.5, 2, 1], velocity: [0, 0, 0] }
    ],
    sources: [
      {
        object: 'actor',
        producer: { instance: 'front', key: 'path' },
        readers: views.map((instance) => ({ instance, key: 'performer' })),
        stepsPerSecond: 24,
        sourceSeconds: [0, 1],
        surfaceIds: ['platform', 'cue'],
        requireReplay: ['time', 'state', 'events']
      }
    ],
    plays: [
      {
        object: 'actor',
        clip: 'stage',
        playbackId: 'once',
        segments: [{ outputFrames: [0, 24], sourceStartSeconds: 0, rate: 1 }]
      }
    ],
    sounds: [{ track: 'light', object: 'actor', surfaceId: 'cue', asset: 'tone.wav', gain: 1 }]
  }
  return { root, toolchainRoot, assembly, world, theme, delivery: true }
}
function visible(image, x0, x1) {
  let mark = 0,
    light = 0
  for (let x = x0; x < x1; x++)
    for (let y = 0; y < image.height; y++) {
      const k = 4 * (y * image.width + x)
      const [r, g, b] = image.data.subarray(k, k + 3)
      if (r === 255 && g === 73 && b === 218) mark++
      if (r < 175 && g > 195 && b > 195) light++
    }
  return { mark, light }
}
test('升降台的贴合和滑行驱动双机位标记、光区追光和一次实响，倒转轨迹与镜头排列后仍可定位', async (t) => {
  for (const reversed of [false, true]) {
    const input = project(reversed)
    const start = reversed ? 6 : 0,
      end = reversed ? 20 : 23
    const run = await capture(input, start, end)
    const {
      result: { runId },
      movie: { receipt },
      request,
      outDir
    } = run
    const { samples, cues } = run.read()
    const evidence = []
    for (const sample of samples) {
      const { frame, states, reads } = sample
      assert.equal(states.length, 1)
      assert.equal(reads.filter((r) => r.view).length, 2)
      const { contacts } = states[0]
      const support = contacts.find((c) => c.surfaceId === 'platform')
      assert.equal(support?.kind, frame < 6 || frame >= 18 ? 'attached' : frame < 12 ? 'sliding' : undefined)
      const lit = frame >= 9 && frame < 15
      assert.equal(
        contacts.some((c) => c.surfaceId === 'cue'),
        lit
      )
      const image = PNG.sync.read(readFileSync(sample.evidence.image.path))
      const regions = [visible(image, 0, image.width / 2), visible(image, image.width / 2, image.width)]
      evidence.push({ frame, regions, contacts })
      for (const region of regions) {
        assert.ok(region.mark > 0, 'missing label ' + JSON.stringify({ frame, region }))
        assert.equal(region.light > 0, lit, JSON.stringify({ frame, region }))
      }
    }
    const sample = (9 - start) * 2000
    assert.deepEqual(
      cues.map((c) => c.localSample),
      [sample]
    )
    const checks = await verifyDelivery(request, receipt, {
      pulses: [{ sample: sample + 14, radius: 14, minPeak: 0.06 }]
    })
    assert.ok(
      checks.verdicts.every((v) => v.status === 'pass'),
      JSON.stringify(checks)
    )
    acceptDelivery(outDir, { runId, checks, receipt })
    const reference = {
      object: 'actor',
      playbackId: 'once',
      clock: { frames: [start, end + 1], sourceStartSeconds: start / 24, rate: 1 },
      fps: 24,
      tolerance: { seconds: 1e-10, metres: 1e-10, speed: 1e-10 },
      readers: [{ instancePath: 'front', key: 'performer', frames: [start, end + 1] }],
      projection: { instancePath: 'front', radiusPx: 2, marker: [255, 73, 218] }
    }
    const context = {
      outDir,
      runId,
      reference,
      delivery: { receipt, checks, expectedSamples: (end - start + 1) * 2000 }
    }
    const projection = worldFrameVerdicts(context).find((row) => row.ruleId === 'G14/WORLD-PROJECTION')
    assert.equal(projection.status, 'pass', JSON.stringify(projection))
    reference.projection.marker = [217, 17, 22]
    assert.equal(worldFrameVerdicts(context).find((row) => row.ruleId === 'G14/WORLD-PROJECTION').status, 'block')
    assert.equal(worldMediaVerdicts(context, receipt.media.path).at(-1).status, 'needs-threshold')
    context.delivery.pulses = [{ sample: sample + 14, radius: 14, minPeak: 0.06 }]
    assert.equal(worldMediaVerdicts(context, receipt.media.path).at(-1).status, 'pass')
    assert.notEqual(
      worldMediaVerdicts({ ...context, outDir: outDir + '/unknown' }, receipt.media.path)[0].status,
      'pass'
    )
    context.delivery.pulses[0].sample = 50
    assert.equal(worldMediaVerdicts(context, receipt.media.path).at(-1).status, 'block')
    writeFileSync(join(outDir, 'stage.json'), JSON.stringify({ evidence, cues, checks }, null, 2))
    t.diagnostic(outDir)
  }
})
