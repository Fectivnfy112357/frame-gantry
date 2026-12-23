import { compileAssembly } from '@framegantry/compiler'
import { renderArtifact, buildHyperframesArgv } from '@framegantry/runtime'
import { writeFileSync, readFileSync, cpSync, mkdirSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { createHash } from 'node:crypto'
import { fps, seconds, flight } from './src/flight.mjs'
import { districts } from './src/districts.mjs'
const base = import.meta.dirname,
  toolchainRoot = resolve(base, '../..')
const save = (name, obj) => writeFileSync(name, JSON.stringify(obj, null, 2))

export async function compileFlight(work, root, shot, frames) {
  // 预览和分段都保留整条轨道，灯牌、水面、车辆和摄影机共用同一工程时刻。
  const { width, height } = shot
  const times = Array.from({ length: fps * seconds }, (_, i) => i / fps)
  const outDir = join(root, 'capture'),
    comp = join(root, 'components/shots/estuary')
  mkdirSync(root)
  console.log('捕获目录', root)
  mkdirSync(comp, { recursive: true })
  cpSync(join(base, 'src'), join(comp, 'src'), { recursive: true })
  writeFileSync(join(comp, 'src/shot.mjs'), 'export default ' + JSON.stringify(shot))
  writeFileSync(join(comp, 'src/times.ts'), 'export default ' + JSON.stringify(times))
  const theme = {
    id: 'estuary',
    primitives: {},
    semantic: {
      'color.surface': '#142033',
      'color.accent': '#ff5b1f',
      'color.text': '#f6f6f5',
      'color.muted': '#379bba',
      'color.asphalt': '#282632',
      'color.grit': '#5c5961',
      'color.silt': '#877469',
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
      'camera.near': '0.92',
      'camera.far': '10500',
      'post.bloom.threshold': '1.25',
      'post.bloom.strength': '0',
      'post.grain.amount': '0',
      'post.vignette': '0.16',
      'post.dof.aperture': '0',
      'post.dof.focus': '6',
      'post.dof.range': '3'
    }
  }
  const assets = ['aggregate.png', 'glass.png', 'district.png'].map((path) => {
    const data = readFileSync(join(work, 'textures', path))
    writeFileSync(join(comp, path), data)
    return {
      path,
      kind: 'texture',
      required: true,
      bytes: data.length,
      sha256: createHash('sha256').update(data).digest('hex')
    }
  })
  const manifest = {
    manifestVersion: '1.2.0',
    id: 'shot.estuary',
    version: '1.0.0',
    modality: 'three',
    granularity: 'shot',
    inputs: [],
    children: null,
    themeTokens: { consumes: Object.keys(theme.semantic), optional: [] },
    assets,
    license: { source: 'Original procedural city', license: 'All rights reserved', redistributable: false },
    timing: {},
    randomness: { usesSeed: true },
    acceptance: {},
    capabilities: { requiresThree: true, requiresWebGL: true, requiresPixi: false, perFrameRender: true },
    drawContract: { perFrameRender: true, awaitReady: true, deterministic: true },
    failureHints: {}
  }
  save(join(comp, 'manifest.json'), manifest)
  const doc = {
    assemblyVersion: 'qpa/1.1.0',
    composition: { id: 'estuary', width, height, fps, durationFrames: times.length, seed: 8173 },
    theme: { base: theme.id },
    components: [{ path: 'city', component: { id: manifest.id, version: manifest.version }, stage: 'three' }]
  }
  const path = times.map(flight),
    track = (key) => path.map((p, frame) => ({ frame, value: key ? p[key] : 80, ease: 'linear' }))
  const shotEffects = {
    limits: {
      residentBytes: 268435456,
      scratchBytes: 134217728,
      points: 3000000,
      vertices: 4000000,
      indices: 12000000
    },
    views: [
      {
        instance: 'city',
        span: [0, times.length],
        aim: { instance: 'city', kind: 'point', id: 'course' },
        move: { kind: 'orbit', radius: track(), yawDeg: track('yaw'), pitchDeg: track('pitch') },
        lens: { kind: 'fov', verticalDeg: track('fov') },
        rollDeg: track('roll')
      }
    ]
  }
  save(join(root, 'flight.json'), { doc, shotEffects, theme, times, path, shot, frames })
  const sites = districts(),
    ordinary = sites.filter((site) => site.kind === 'block').length
  if (sites.length !== 3120 || ordinary * 4 !== sites.length) throw Error('unexpected district mix')
  save(join(root, 'districts.json'), { width: 6250, length: 8000, landmarks: sites.length - ordinary, ordinary, sites })
  const { artifact, plan } = await compileAssembly(doc, {
    root,
    toolchainRoot,
    outDir,
    theme,
    themeId: theme.id,
    shotEffects,
    pathTracing: true
  })
  return { artifact, plan, outDir, path }
}

if (import.meta.main) {
  const [work, from, to] = process.argv.slice(2)
  const start = Number(from)
  const end = Number(to)
  if (!work || !Number.isInteger(start) || !Number.isInteger(end) || start < 0 || end < start || end >= seconds * fps)
    throw Error('用法：node examples/estuary/render.mjs 工作目录 起始帧 结束帧（含）')

  const shot = { width: 2048, height: 1152, samples: 24, bounces: 4 }
  const { width, height } = shot
  const root = resolve(work, `frames-${start}-${end}`)
  const { artifact, plan, outDir } = await compileFlight(work, root, shot)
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
    segments: [{ index: 0, start, end, frames: count }],
    ...cfg,
    root: toolchainRoot,
    outDir,
    argv: buildArgv(),
    buildArgv,
    selfCompare: false,
    // 积分以绝对帧为单位独立执行，分段长度决定整段耗时上限。
    stallGapMs: 600000,
    totalTimeoutMs: 600000 + count * 120000
  })
  const frames = result.first.frames
  if (!result.runId || frames.count !== count || frames.naming.gaps.length) throw Error('incomplete flight')
  save(join(root, 'receipt.json'), { runId: result.runId, frames, start, end, encodeSpec: plan.encodeSpec })
  console.log(result.runId, frames.count)
}
