import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { compileAssembly } from '@framegantry/compiler'
import { buildHyperframesArgv, queryWorld, renderArtifact } from '@framegantry/runtime'
import { postprocess } from '@framegantry/postprocess'

// 工程在空目录中创建。只有调用脚本需要知道引擎根目录。
const toolchainRoot = resolve(process.argv[2] ?? '.')
const base = process.argv[2] ? process.cwd() : join(toolchainRoot, 'out/scene')
mkdirSync(base, { recursive: true })
const root = process.argv[2] ? base : mkdtempSync(join(base, 'single-'))
const component = join(root, 'components/shots/slider')
const label = join(root, 'components/effects/label')
for (const dir of [component, label]) {
  mkdirSync(join(dir, 'src'), { recursive: true })
}
const save = (dir, path, data) => writeFileSync(join(dir, path), JSON.stringify(data, null, 2), { flag: 'wx' })
const theme = {
  id: 'night',
  primitives: {},
  semantic: {
    'color.surface': '#142036',
    'color.accent': '#ffb642',
    'color.text': '#f1f3ff',
    'color.muted': '#7791b4',
    'material.roughness': '0.55',
    'material.metalness': '0.16',
    'light.key.intensity': '1.4',
    'light.key.color': '#ffffff',
    'light.fill.intensity': '0.5',
    'light.fill.color': '#aec8fe',
    'light.ambient.intensity': '0.35',
    'light.ambient.color': '#ffffff',
    'light.shadow.softness': '0.35',
    'camera.fov': '45',
    'camera.near': '0.1',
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
  id: 'shot.slider',
  version: '1.0.0',
  modality: 'three',
  granularity: 'shot',
  inputs: [{ name: 'distance', type: 'number', required: true, range: [0.1, 2] }],
  children: null,
  assets: [],
  timing: {},
  acceptance: {},
  failureHints: {},
  license: { source: 'local drawing', license: 'MIT', redistributable: true },
  randomness: { usesSeed: true },
  themeTokens: {
    consumes: [
      'color.surface',
      'color.text',
      'color.accent',
      'color.muted',
      'light.ambient.color',
      'light.ambient.intensity',
      'light.key.color',
      'light.key.intensity',
      'light.shadow.softness'
    ],
    optional: []
  },
  capabilities: { requiresThree: true, requiresWebGL: true, requiresPixi: false, perFrameRender: true },
  drawContract: { perFrameRender: true, awaitReady: true, deterministic: true }
}
save(component, 'manifest.json', manifest)
save(component, 'src/domain-results.json', { outputs: { center: { kind: 'screenProjection', objectIds: ['slider'] } } })
writeFileSync(
  join(component, 'src/index.ts'),
  `
export default {
  mount(el, ctx) {
    ctx.world.motion('path', {
      partId: 'center',
      keys: [{frame: 0, position: [-ctx.slots.distance, 1, 0]}, {frame: 120, position: [ctx.slots.distance, 1, 0]}]
    })
    ctx.world.bind('item')
    el.take = ctx.scene3d.direct(ctx, {
      camera: {type: 'fixed', position: [0, 1, 5], lookAt: [0, 1, 0], fov: 45},
      sky: {kind: 'gradient', zenith: 'color.surface', horizon: 'color.muted', sun: {elevation: 30, azimuth: 90}}
    })
    const block = ctx.scene3d.structure().box([0, 1, 0], [0.4, 0.4, 0.4], ctx.material('color.accent'))
    ctx.scene.add(block)
    el.block = block
    ctx.domain.publish({
      ref:{instancePath:ctx.instancePath,objectId:'slider',resultName:'center'},
      kind:'screenProjection',space:'screen',dependencies:[],
      instanceStartSeconds:ctx.clock.instanceStartFrame/ctx.fps,
      window:{fromSeconds:ctx.clock.instanceStartFrame/ctx.fps,toSeconds:(ctx.clock.instanceStartFrame+ctx.frames)/ctx.fps},
      sample: seconds => ctx.scene3d.projectOpaqueAnchor(block.position.toArray(), ctx.composition, {
        objectId:'slider', resultName:'center', viewId:ctx.instancePath, seconds
      })
    })
  },
  drawAt({el,clock,world}) {
    const [item] = world.read('item')
    el.take.setFrame(clock)
    el.block.position.set(...item.position)
  }
}
`,
  { flag: 'wx' }
)
save(label, 'manifest.json', {
  ...manifest,
  id: 'effect.label',
  modality: 'dom',
  granularity: 'effect',
  inputs: [],
  themeTokens: { consumes: ['color.text'], optional: [] },
  randomness: { usesSeed: false },
  capabilities: { requiresThree: false, requiresWebGL: false, requiresPixi: false, perFrameRender: false },
  drawContract: { perFrameRender: false, awaitReady: true, deterministic: true }
})
save(label, 'src/domain-results.json', { inputs: { anchor: { kind: 'screenProjection', required: true } } })
writeFileSync(
  join(label, 'src/index.ts'),
  `
export default {
  mount(el, ctx) {
    ctx.results.bind('anchor', 'screenProjection', 'screen', true)
    el.dot = ctx.dom.box({x:0, y:0, w:6, h:6, background:'color.text'})
  },
  drawAt({el, results}) {
    const {point} = results.read('anchor')
    if (!point) throw Error('slider center outside the view')
    el.dot.set({x:point[0]-3, y:point[1]-3})
  }
}
`,
  { flag: 'wx' }
)
const composition = { id: 'sliding-block', width: 320, height: 180, fps: 24, durationFrames: 24, seed: 7 }
const assembly = {
  assemblyVersion: 'qpa/1.1.0',
  composition,
  theme: { base: theme.id },
  components: [
    { path: 'view', stage: 'three', component: { id: manifest.id, version: manifest.version }, slots: { distance: 1 } },
    {
      path: 'marker',
      stage: 'dom',
      component: { id: 'effect.label', version: '1.0.0' },
      resultRefs: { anchor: { instancePath: 'view', objectId: 'slider', resultName: 'center' } }
    }
  ]
}
const world = {
  id: 'track',
  surfaces: [],
  sources: [
    {
      object: 'slider',
      producer: { instance: 'view', key: 'path' },
      readers: [{ instance: 'view', key: 'item' }],
      stepsPerSecond: 120,
      sourceSeconds: [0, 1],
      surfaceIds: [],
      requireReplay: ['time', 'state']
    }
  ],
  plays: [
    {
      object: 'slider',
      clip: 'slide',
      playbackId: 'once',
      segments: [
        {
          outputFrames: [0, 24],
          sourceStartSeconds: 0,
          rate: 1
        }
      ]
    }
  ]
}
const outDir = join(root, 'output')
save(root, 'input.json', { assembly, theme, world })
const { artifact, plan } = await compileAssembly(assembly, {
  root,
  toolchainRoot,
  theme,
  themeId: theme.id,
  outDir,
  world
})
const capture = { workers: 1, envDrift: false }
const argv = buildHyperframesArgv({
  ...capture,
  compositionFile: artifact.entry,
  outDir: join(outDir, 'frames'),
  compositionWidth: composition.width,
  compositionHeight: composition.height,
  fps: composition.fps
})
const result = await renderArtifact(artifact, plan, {
  ...capture,
  root: toolchainRoot,
  outDir,
  argv,
  selfCompare: false
})
if (!result.runId || result.first.frames.count !== composition.durationFrames || result.first.frames.naming.gaps.length)
  throw Error('incomplete render')
const sample = queryWorld(outDir, { runId: result.runId, object: 'slider', view: 'view', frame: 12 }).samples[0]
const projection = sample.reads[0].projections[0]
console.log({
  sourceSeconds: sample.states[0].sourceSeconds,
  position: sample.states[0].position,
  pixel: projection.pixel
})
const movie = await postprocess({
  framesDir: result.first.frames.dir,
  fps: composition.fps,
  audio: null,
  audioTracks: result.audioTracks,
  encodeSpec: { ...plan.encodeSpec, streamLayout: result.audioTracks.length ? 'video+audio' : 'video' },
  outFile: join(outDir, 'slide.mp4'),
  target: { lufs: null, truePeakDbtp: null }
})
console.log({
  root,
  frames: result.first.frames.dir,
  count: result.first.frames.count,
  runId: result.runId,
  movie: movie.mediaPath
})
