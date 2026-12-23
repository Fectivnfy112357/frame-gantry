import { compileAssembly } from '@framegantry/compiler'
import { renderArtifact, buildHyperframesArgv } from '@framegantry/runtime'
import { writeFileSync, readFileSync, copyFileSync, mkdirSync, readdirSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { execFileSync } from 'node:child_process'
import { joints, keys, samples, bell, exposures } from './track.mjs'
const base = import.meta.dirname,
  toolchainRoot = resolve(base, '../..')
const fps = 30,
  width = 1080,
  height = 1920
const [work, frameArg] = process.argv.slice(2)
const preview = frameArg !== undefined
const frame = Number(frameArg ?? 0)
const start = exposures.slice(0, frame).reduce((n, p) => n + p.times.length, 0)
const end = preview ? start + (exposures[frame]?.times.length ?? 0) - 1 : samples.length - 1
if (!work || process.argv.length > 4 || !Number.isInteger(frame) || frame < 0 || frame >= exposures.length)
  throw Error('用法：node examples/moonwake/render.mjs 工作目录 [绝对帧号 0–449]')

// 单帧预览和整片使用完全相同的世界与机位轨道，仅捕获区间不同。
const root = resolve(work, preview ? 'frame-' + frame : 'film'),
  outDir = join(root, 'capture'),
  comp = join(root, 'components/shots/moonwake')
mkdirSync(root)
mkdirSync(join(comp, 'src'), { recursive: true })
const save = (name, o) => writeFileSync(name, JSON.stringify(o))
save(join(root, 'exposures.json'), exposures)
save(join(root, 'take.json'), { bell })
const shaders = {}
for (const file of readdirSync(join(base, 'src'))) {
  const path = join(base, 'src', file)
  if (/\.(ts|mjs)$/.test(file)) copyFileSync(path, join(comp, 'src', file))
  else if (/\.(glsl|vert|frag)$/.test(file)) shaders[file] = readFileSync(path, 'utf8')
}
for (const [name, o] of Object.entries({ shaders, movement: { joints, keys, samples } }))
  writeFileSync(join(comp, 'src', name + '.ts'), 'export default ' + JSON.stringify(o))
const theme = {
  id: 'moonwake',
  primitives: {},
  semantic: {
    'color.cloud': '#a9d3ff',
    'color.haze': '#75a0c1',
    'color.patina': '#a2adb9',
    'color.frost': '#d1e6f9',
    'color.surface': '#142033',
    'color.accent': '#ff5b1f',
    'color.text': '#f6f6f5',
    'color.muted': '#379bba',
    'material.roughness': '0.34',
    'material.metalness': '0.78',
    'light.key.intensity': '1.4',
    'light.key.color': '#ffc19c',
    'light.fill.intensity': '0.5',
    'light.fill.color': '#81c0ff',
    'light.ambient.intensity': '0.35',
    'light.ambient.color': '#ffffff',
    'light.shadow.softness': '0.35',
    'camera.fov': '60',
    'camera.near': '0.19',
    'camera.far': '3200',
    'post.bloom.threshold': '0.27',
    'post.bloom.strength': '0.26',
    'post.grain.amount': '0.0015',
    'post.vignette': '0.37',
    'sampling.count': '2',
    'sampling.pixel': '0.36',
    'sampling.occlusion': '90',
    'post.occlusion.radius': '0.72',
    'post.occlusion.strength': '0.8',
    'post.dof.aperture': '0.27',
    'post.dof.focus': '10',
    'post.dof.range': '5'
  }
}

const manifest = {
  manifestVersion: '1.2.0',
  id: 'shot.moonwake',
  version: '1.0.0',
  modality: 'three',
  granularity: 'shot',
  inputs: [],
  children: null,
  themeTokens: { consumes: Object.keys(theme.semantic), optional: [] },
  assets: [],
  license: { source: 'Original procedural whale', license: 'All rights reserved', redistributable: false },
  timing: {},
  randomness: { usesSeed: false },
  acceptance: {},
  capabilities: { requiresThree: true, requiresWebGL: true, requiresPixi: false, perFrameRender: true },
  drawContract: { perFrameRender: true, awaitReady: true, deterministic: true },
  failureHints: {}
}
save(join(comp, 'manifest.json'), manifest)
const doc = {
  assemblyVersion: 'qpa/1.1.0',
  composition: { id: 'moonwake', width, height, fps, durationFrames: samples.length, seed: 8173 },
  theme: { base: theme.id },
  components: [{ path: 'tide', component: { id: manifest.id, version: manifest.version }, stage: 'three' }]
}
const track = (key) => samples.map((p, frame) => ({ frame, value: p[key], ease: 'linear' }))
const shotEffects = {
  limits: { residentBytes: 1073741824, scratchBytes: 134217728, points: 3000000, vertices: 8000000, indices: 26000000 },
  views: [
    {
      instance: 'tide',
      span: [0, samples.length],
      aim: { instance: 'tide', kind: 'point', id: 'look' },
      move: { kind: 'orbit', radius: track('radius'), yawDeg: track('yaw'), pitchDeg: track('pitch') },
      lens: { kind: 'fov', verticalDeg: track('fov') },
      rollDeg: track('roll')
    }
  ]
}

const world = {
  id: 'flight',
  surfaces: [],
  sources: [
    {
      object: 'whale',
      producer: { instance: 'tide', key: 'swim' },
      readers: [{ instance: 'tide', key: 'rider' }],
      stepsPerSecond: 120,
      sourceSeconds: [0, samples.length / fps],
      surfaceIds: [],
      requireReplay: ['time', 'state']
    }
  ],
  plays: [
    {
      object: 'whale',
      clip: 'drift',
      playbackId: 'once',
      segments: [{ outputFrames: [0, samples.length], sourceStartSeconds: 0, rate: 1 }]
    }
  ]
}
save(join(root, 'assembly.json'), { doc, shotEffects, theme, world })
const { artifact, plan } = await compileAssembly(doc, {
  root,
  toolchainRoot,
  outDir,
  theme,
  themeId: theme.id,
  shotEffects,
  world
})
const cfg = { workers: 1, envDrift: false }
const buildArgv = (range) =>
  buildHyperframesArgv({
    ...cfg,
    compositionFile: artifact.entry,
    outDir: join(outDir, 'frames'),
    compositionWidth: width,
    compositionHeight: height,
    fps,
    range
  })
const count = end - start + 1
const result = await renderArtifact(artifact, plan, {
  // 控制单次浏览器捕获时长，各段使用同一源时间与相机轨道。
  segments: Array.from({ length: Math.ceil(count / 75) }, (_, index) => {
    const first = start + index * 75,
      last = Math.min(end, first + 74)
    return { index, start: first, end: last, frames: last - first + 1 }
  }),
  ...cfg,
  root: toolchainRoot,
  outDir,
  argv: buildArgv(),
  buildArgv,
  selfCompare: false,
  totalTimeoutMs: 3000000
})
const frames = result.first.frames
if (!result.runId || frames.count !== count || frames.naming.gaps.length) throw Error('捕获帧缺失或运行记录不完整')
save(join(root, 'receipt.json'), { runId: result.runId, frames, start, end, encodeSpec: plan.encodeSpec })
console.log(result.runId, frames.count)

execFileSync(process.execPath, [join(base, 'deliver.mjs'), root, ...(preview ? [String(frame)] : [])], {
  stdio: 'inherit'
})
