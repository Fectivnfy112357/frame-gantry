import { lamps, finishes, environment } from './stage.mjs'
import { writeFileSync, mkdirSync, mkdtempSync, copyFileSync } from 'node:fs'
import { resolve, join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { compileAssembly, exposureCapturePlan, exposureScale } from '@framegantry/compiler'
import { renderArtifact, buildHyperframesArgv, queryWorld } from '@framegantry/runtime'
import { camera, split, scene, sm } from './src/score.mjs'
const base = dirname(fileURLToPath(import.meta.url)),
  toolchainRoot = resolve(base, '../..')
const [tag = 'boards', res = '960', sampling = '1,3.5,7,10.5,13,15.5,18,21,24.5,28'] = process.argv.slice(2)
const fps = 24,
  width = Number(res),
  height = (width * 9) / 16
const rotary = sampling === 'rotary' || sampling === 'testExposure' || sampling === 'plan'
const full = rotary || sampling === 'film'
const times = full
  ? Array.from({ length: 720 }, (_, i) => i / fps)
  : sampling.startsWith('every')
    ? Array.from({ length: Math.ceil(720 / +sampling.slice(5)) }, (_, i) => (i * +sampling.slice(5)) / fps)
    : sampling.split(',').map(Number)
const batch = tag === 'samples'
const n = times.length,
  root =
    process.argv[5] && /^[a-z]+-[a-zA-Z0-9]{6}$/.test(process.argv[5]) && process.argv[5].startsWith(tag + '-')
      ? join(base, process.argv[5])
      : mkdtempSync(join(base, tag + '-')),
  outDir = join(root, 'picture')
console.log('ROOT', root)
const comp = join(root, 'components/shots/pulse')
mkdirSync(join(comp, 'src'), { recursive: true })
const save = (path, data) => writeFileSync(path, JSON.stringify(data, null, 2))
for (const name of ['index.ts', 'parts.ts', 'score.mjs', 'studio.ts', 'type.ts', 'field.ts'])
  copyFileSync(join(base, 'src', name), join(comp, 'src', name))
writeFileSync(join(comp, 'src', 'timing.ts'), 'export default ' + JSON.stringify(times))
const theme = {
  id: 'ceramic',
  primitives: {},
  semantic: {
    ...finishes(),
    'color.surface': '#15161a',
    'color.text': '#f6f6f5',
    'color.accent': '#ff581b',
    'color.muted': '#8c8984',
    'material.roughness': '0.28',
    'material.metalness': '0.86',
    'light.key.intensity': '1.4',
    'light.key.color': '#ffffff',
    'light.fill.intensity': '0.5',
    'light.fill.color': '#aec8fe',
    'light.ambient.intensity': '0.35',
    'light.ambient.color': '#ffffff',
    'light.shadow.softness': '0.35',
    'camera.fov': '36',
    'camera.near': '0.025',
    'camera.far': '120',
    'post.bloom.threshold': '0.65',
    'post.bloom.strength': '0',
    'post.grain.amount': '0',
    'post.vignette': '0',
    'post.dof.aperture': '0',
    'post.dof.focus': '6',
    'post.dof.range': '3'
  }
}
const manifest = {
  manifestVersion: '1.2.0',
  id: 'shot.pulse',
  version: '1.0.0',
  modality: 'three',
  granularity: 'shot',
  inputs: [],
  children: null,
  themeTokens: { consumes: Object.keys(theme.semantic), optional: [] },
  assets: [environment(comp)],
  license: { source: 'Original VEYRA procedural product film', license: 'All rights reserved', redistributable: false },
  timing: full ? { cutPointsDeclared: split.slice(1, -1).map((s) => s * fps) } : {},
  randomness: { usesSeed: false },
  acceptance: {},
  capabilities: { requiresThree: true, requiresWebGL: true, requiresPixi: false, perFrameRender: true },
  drawContract: { perFrameRender: true, awaitReady: true, deterministic: true },
  failureHints: {}
}
save(join(comp, 'manifest.json'), manifest)
const doc = {
  assemblyVersion: 'qpa/1.1.0',
  composition: { id: 'pulse', width, height, fps, durationFrames: n, seed: 9602 },
  theme: { base: theme.id },
  components: [{ path: 'stage', component: { id: 'shot.pulse', version: '1.0.0' }, stage: 'three' }]
}
const shots = times.map(camera)
const track = (idx) => shots.map((a, frame) => ({ frame, value: a[idx], ease: 'linear' }))
const shotEffects = {
  limits: { residentBytes: 268435456, scratchBytes: 134217728, points: 3000000, vertices: 4000000, indices: 12000000 },
  views: [
    {
      instance: 'stage',
      span: [0, n],
      aim: { instance: 'stage', kind: 'point', id: 'target' },
      move: { kind: 'orbit', radius: track(0), yawDeg: track(1), pitchDeg: track(2) },
      lens: { kind: 'fov', verticalDeg: track(3) },
      rollDeg: track(4)
    }
  ]
}
const world = {
  id: 'acoustic',
  surfaces: [],
  sources: [
    {
      object: 'crown',
      producer: { instance: 'stage', key: 'lift' },
      readers: [{ instance: 'stage', key: 'assembly' }],
      stepsPerSecond: fps,
      sourceSeconds: [0, n / fps],
      surfaceIds: [],
      requireReplay: ['state', 'time']
    }
  ],
  plays: [
    {
      object: 'crown',
      clip: 'baffle',
      playbackId: 'take',
      segments: [{ outputFrames: [0, n], sourceStartSeconds: 0, rate: 1 }]
    }
  ]
}
const proto = shotEffects.views[0]
shotEffects.views = []
for (let f = 0; f < n;) {
  const i = scene(times[f]).i
  let end = f + 1
  while (end < n && scene(times[end]).i === i) end++
  const v = structuredClone(proto)
  const restrict = (a) => a.slice(Math.min(f, n - 2), Math.max(end, f + 2))
  for (const k of ['radius', 'yawDeg', 'pitchDeg']) v.move[k] = restrict(v.move[k])
  v.lens.verticalDeg = restrict(v.lens.verticalDeg)
  v.rollDeg = restrict(v.rollDeg)
  v.span = [f, end]
  const point = (id) => ({ id, kind: 'point', instance: 'stage' })
  if ([0, 1, 4, 7].includes(i)) {
    v.focus = {
      from: point('target'),
      to: point('detail'),
      mix: [
        { frame: f, value: 0.15, ease: 'smooth' },
        { frame: Math.max(f + 1, end - 1), value: 1, ease: 'linear' }
      ],
      range: 0.19,
      aperture: 1.05
    }
  }
  if (batch) {
    if (i !== 1) throw Error('unexpected shot in rotary pass')
    v.focus.mix = times.map((t, frame) => ({ frame, value: 0.15 + 0.85 * sm((t * fps - 72) / 71), ease: 'linear' }))
  }
  shotEffects.views.push(v)
  f = end
}
shotEffects.lamps = lamps(times, shotEffects.views)
// 窗口沿用整片时钟，局部捕获前后不会改变快门的实际裁切边界。
const start = 72,
  end = sampling === 'testExposure' ? 74 : 143
const exposure = rotary ? { authorized: true, samples: 5, shutter: 1, shot: { start: 72, end: 143 } } : undefined
if (rotary) shotEffects.cuts = [{ kind: 'shutter', span: [72, 144], target: 'scene', scale: 0.645 }]
save(join(root, 'input.json'), { doc, world, shotEffects, theme, times, exposure })
const { artifact, plan } = await compileAssembly(doc, {
  subframe: rotary,
  root,
  toolchainRoot,
  outDir,
  world,
  shotEffects,
  theme,
  themeId: theme.id
})
if (sampling === 'plan') {
  const plans = Array.from({ length: end - start + 1 }, (_, j) => {
    const frame = start + j
    return exposureCapturePlan(
      { frame, fps, shot: exposure.shot, shutter: exposure.shutter },
      exposure.samples,
      exposure.authorized,
      exposureScale(artifact, frame)
    )
  })
  save(join(root, 'plans.json'), plans)
  process.exit(0)
}
const cfg = { workers: 1, envDrift: false }
const make = (range) =>
  buildHyperframesArgv({
    ...cfg,
    compositionFile: artifact.entry,
    outDir: join(outDir, 'frames'),
    compositionWidth: width,
    compositionHeight: height,
    fps,
    range
  })
console.log('compiled', plan.encodeSpec)
const boundaries = sampling === 'film' ? [0, 72, 144, 288, 408, 492, 636, 720] : batch ? [0, 120, 240, 360] : null
const segments = boundaries
  ?.slice(1)
  .map((end, index) => ({ index, start: boundaries[index], end: end - 1, frames: end - boundaries[index] }))
const r = await renderArtifact(artifact, plan, {
  ...cfg,
  root: toolchainRoot,
  outDir,
  argv: make(),
  buildArgv: make,
  selfCompare: false,
  exposure,
  segments: rotary ? [{ index: 0, start, end, frames: end - start + 1 }] : segments,
  resume: Boolean(segments),
  totalTimeoutMs: 3200000
})
const frames = r.first.frames
if (frames.count !== (rotary ? end - start + 1 : n) || frames.naming.gaps.length) throw Error('missing frames')
const at = times.findIndex((v) => v >= 11)
const record = queryWorld(outDir, { runId: r.runId, object: 'crown', frame: rotary ? start : Math.max(at, 0) })
if (rotary && (r.selection.kind !== 'exposure' || r.exposure.frames !== frames.count))
  throw Error('missing native exposure')
save(join(root, 'receipt.json'), {
  runId: r.runId,
  frames,
  segments: r.segments?.map(({ startFrame, endFrame, reused }) => ({ startFrame, endFrame, reused })),
  source: record.samples[0].states,
  encoder: plan.encodeSpec,
  exposure: r.exposure
})
console.log('capture', frames.count, r.runId, r.exposure?.dir ?? '')
