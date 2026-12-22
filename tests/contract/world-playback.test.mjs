import test from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { PNG } from 'pngjs'
import { compileAssembly, readWorldManifest, prepareWorldRecords, findCapabilities } from '@framegantry/compiler'
import { ASSEMBLY_VERSION, sha256Hex } from '@framegantry/schema'
import { buildHyperframesArgv, renderArtifact } from '@framegantry/runtime'
import { fixtureManifest, fixtureTheme } from '../helpers/engine-fixtures.ts'
import { gatesForStage, worldFrameVerdicts } from '@framegantry/gates'
import { registerAllGates } from '@framegantry/gates/all'

const toolchainRoot = process.cwd()
function project() {
  const base = join(toolchainRoot, 'out/world')
  mkdirSync(base, { recursive: true })
  const root = mkdtempSync(join(base, 'playback-'))
  const component = join(root, 'components/effects/marker')
  mkdirSync(join(component, 'src'), { recursive: true })
  const manifest = fixtureManifest('effect.marker', 'dom', ['color.text'])
  const audio = execFileSync('ffmpeg', [
    '-hide_banner',
    '-loglevel',
    'error',
    '-f',
    'lavfi',
    '-i',
    'sine=f=880:d=0.01:r=48000',
    '-f',
    'wav',
    'pipe:1'
  ])
  writeFileSync(join(component, 'hit.wav'), audio)
  manifest.assets.push({
    kind: 'audio',
    path: 'hit.wav',
    bytes: audio.length,
    required: true,
    sha256: sha256Hex(audio)
  })
  writeFileSync(join(component, 'manifest.json'), JSON.stringify(manifest))
  writeFileSync(
    join(component, 'src/index.ts'),
    `
    export default {
      mount(s,ctx){
        if(ctx.instancePath==='source'){
          ctx.world.motion('moving',{partId:'tip',keys:[{frame:0,position:[-2,0,0]},{frame:360,position:[2,0,0]}]})
          return
        }
        ctx.world.bind('probe')
        ctx.dom.tree({tag:'svg',attrs:{width:128,height:72},style:{x:0,y:0},children:[
          {tag:'circle',id:'dot',attrs:{cx:0,cy:ctx.instancePath==='wide'?12:40,r:4},style:{fill:'color.text'}}
        ]})
        s.dot=ctx.dom.get('dot')
      },
      drawAt(ctx){
        if(!ctx.el.dot)return
        const samples=ctx.world.read('probe')
        if(!Object.isFrozen(samples)||!Object.isFrozen(samples[0].position))throw Error('mutable state')
        ctx.el.dot.set({cx:48+samples[0].position[0]*16})
      }
    }`
  )
  const theme = fixtureTheme()
  const doc = {
    assemblyVersion: ASSEMBLY_VERSION,
    composition: { id: 'probe', width: 128, height: 72, durationFrames: 4, fps: 24, seed: 8 },
    theme: { base: theme.id },
    components: ['source', 'wide', 'close'].map((path) => ({
      path,
      component: { id: manifest.id, version: manifest.version },
      stage: 'dom',
      ...(path === 'source' ? { durationFrames: 1 } : path === 'close' ? { startFrame: 2, durationFrames: 2 } : {})
    }))
  }
  const world = {
    id: 'lab',
    surfaces: [{ id: 'tank', min: [0, -1, -1], max: [1, 1, 1], velocity: [0, 0, 0] }],
    sources: [
      {
        object: 'needle',
        producer: { instance: 'source', key: 'moving' },
        readers: ['wide', 'close'].map((instance) => ({ instance, key: 'probe' })),
        stepsPerSecond: 120,
        sourceSeconds: [0, 3],
        surfaceIds: ['tank'],
        requireReplay: ['time', 'state', 'events']
      }
    ],
    plays: [
      {
        object: 'needle',
        clip: 'cross',
        playbackId: 'take',
        segments: [{ outputFrames: [0, 4], sourceStartSeconds: 0, rate: 18 }]
      }
    ],
    sounds: [{ track: 'sfx', object: 'needle', surfaceId: 'tank', asset: 'hit.wav', gain: 1 }]
  }
  const build = (options = {}) =>
    compileAssembly(doc, {
      root,
      toolchainRoot,
      outDir: mkdtempSync(join(root, 'build-')),
      theme,
      themeId: theme.id,
      world,
      ...options
    })
  return { doc, world, build, component, manifest }
}

test('独立三维机位只使用自己的设计或视口大小，不改变其他实例的全画幅', async () => {
  const { build, doc, manifest, component } = project()
  Object.assign(manifest, fixtureManifest('effect.marker', 'three', ['color.text']), { assets: manifest.assets })
  for (const instance of doc.components) {
    instance.stage = 'three'
    instance.rect = { x: 0, y: 0, w: 64, h: 72 }
  }
  for (const layout of [undefined, { designWidth: 48, designHeight: 54, origin: 'center' }]) {
    writeFileSync(join(component, 'manifest.json'), JSON.stringify({ ...manifest, layout }))
    const { artifact } = await build()
    const instances = JSON.parse(readFileSync(artifact.entry, 'utf8').match(/var INSTANCES = (.*);/)[1])
    assert.equal(instances[0].t.width, 128)
    assert.equal(instances[1].t.width, layout?.designWidth ?? 64)
    assert.equal(instances[2].t.height, layout?.designHeight ?? 72)
    assert.deepEqual(instances[1].layout, layout)
    const sweep = findCapabilities({ artifact, instancePath: 'wide', goal: 'sweep', phase: 'mount' })
    assert.deepEqual(
      sweep.available.map((e) => e.entry),
      ['ctx.scene3d.geom.sweep']
    )
    assert.equal(findCapabilities({ artifact, instancePath: 'wide', goal: 'bindings.point' }).available.length, 0)
  }
  const limits = { residentBytes: 67108864, scratchBytes: 16777216, points: 1024, vertices: 100000, indices: 300000 }
  const { artifact } = await build({ shotEffects: { limits } })
  assert.equal(findCapabilities({ artifact, instancePath: 'wide', goal: 'bindings.point' }).available.length, 1)
  assert.equal(findCapabilities({ artifact, instancePath: 'wide', goal: 'bindings.layer' }).available.length, 0)
})

test('四类镜头示例可作为编译选项，拒绝非法预算，仅实际启用转场的实例可登记图层', async () => {
  const { build, doc, manifest, component } = project()
  Object.assign(manifest, fixtureManifest('effect.marker', 'three', ['color.text']), { assets: manifest.assets })
  writeFileSync(join(component, 'manifest.json'), JSON.stringify(manifest))
  doc.composition.durationFrames = 24
  doc.composition.width = 1920
  doc.composition.height = 1080
  doc.components = [{ ...doc.components[1], path: 'stage', stage: 'three' }]
  const shots = findCapabilities({ goal: 'shotEffects', phase: 'script', devices: ['requiresThree'] }).available
  assert.equal(shots.length, 4)
  for (const item of shots) {
    const settings = { world: undefined, shotEffects: item.example, subframe: item.id.endsWith('shutter') }
    const { artifact } = await build(settings)
    const query = (goal) => findCapabilities({ artifact, instancePath: 'stage', goal, phase: 'mount' }).available
    assert.equal(query('bindings.layer').length, item.id === 'shotEffects.cuts' ? 1 : 0)
    assert.equal(query('bindings.point').length, 1)
    if (item.id === 'shotEffects.cuts') {
      await assert.rejects(
        build({ ...settings, shotEffects: { ...item.example, limits: { ...item.example.limits, points: 1024 } } }),
        /E_SHOT_CAPACITY/
      )
    }
    await assert.rejects(
      build({ ...settings, shotEffects: { ...item.example, limits: { ...item.example.limits, points: -1 } } }),
      /E_SHOT_EFFECT/
    )
  }
})

test('无图形挂载只准备一次声音。晚开 SVG 读者共享源时刻，原帧逐点相符', async () => {
  const { build, world } = project()
  const { artifact, plan } = await build()
  const compiled = readWorldManifest(artifact)
  assert.equal(readWorldManifest({ ...artifact }), undefined)
  assert.ok(Object.isFrozen(compiled.sources[0].producer))
  assert.equal(compiled.sources[0].producer.instancePath, 'source')
  assert.equal(findCapabilities({ artifact, instancePath: 'wide', goal: 'world.read' }).available.length, 1)
  assert.equal(
    findCapabilities({ artifact, instancePath: 'wide', goal: 'prim.draw.shape', phase: 'draw' }).available.length,
    1
  )
  assert.equal(findCapabilities({ artifact, instancePath: 'source', goal: 'world.read' }).available.length, 0)
  assert.equal(
    findCapabilities({ artifact, instancePath: 'wide', goal: 'sweep', devices: ['requiresThree'] }).available.length,
    0
  )
  assert.equal(
    readdirSync(join(artifact.workDir, 'vendor')).some((name) => /three|pixi/.test(name)),
    false
  )
  const outDir = artifact.workDir
  const argv = buildHyperframesArgv({
    compositionFile: artifact.entry,
    fps: 24,
    workers: 1,
    envDrift: false,
    compositionWidth: 128,
    compositionHeight: 72,
    outDir: join(outDir, 'frames')
  })
  const { first, runId } = await renderArtifact(artifact, plan, {
    root: toolchainRoot,
    outDir,
    argv,
    workers: 1,
    envDrift: false,
    selfCompare: false,
    totalTimeoutMs: 20000
  })
  assert.equal(first.frames.count, 4)
  const reference = {
    object: 'needle',
    playbackId: 'take',
    fps: 24,
    clock: { frames: [0, 4], rate: 18, sourceStartSeconds: 0 },
    trajectory: {
      positionAtZero: [-2, 0, 0],
      velocity: [4 / 3, 0, 0],
      surfaceId: 'tank',
      axis: 0,
      min: 0,
      max: 1,
      seconds: [0, 3]
    },
    tolerance: { seconds: 1e-10, metres: 1e-10, speed: 1e-10 },
    readers: [
      { instancePath: 'wide', key: 'probe', frames: [0, 4] },
      { instancePath: 'close', key: 'probe', frames: [2, 4] }
    ]
  }
  const worldChecks = { outDir, runId, reference }
  registerAllGates()
  const registered = gatesForStage('M').find((g) => g.id === 'G14')
  const checked = (await registered.run({ plan, manifestSet: new Map(), frameStage: first, worldChecks })).filter(
    (row) => row.ruleId.startsWith('G14/WORLD-')
  )
  assert.equal(checked.length, 5, JSON.stringify(checked))
  assert.ok(
    checked.every((row) => row.status === 'pass'),
    JSON.stringify(checked)
  )
  const wrong = structuredClone(worldChecks)
  wrong.reference.trajectory.min = 0.2
  wrong.reference.readers[1].frames[0] = 1
  const rejected = worldFrameVerdicts(wrong)
  assert.equal(rejected.find((r) => r.ruleId === 'G14/WORLD-CROSSING').status, 'block')
  assert.equal(rejected.find((r) => r.ruleId === 'G14/WORLD-READ').field, 'frame 1')
  delete wrong.reference.tolerance
  assert.ok(worldFrameVerdicts(wrong).some((row) => row.status === 'needs-threshold'))
  const observations = first.archives[0].commits.map((c) => JSON.parse(readFileSync(c.file.path, 'utf8')).observation)
  const { manifest } = observations[0]
  assert.deepEqual(manifest.world, compiled)
  assert.deepEqual(
    manifest,
    prepareWorldRecords(
      compiled,
      manifest.records.map((r) => r.input),
      24,
      8
    )
  )
  assert.equal(manifest.cues.length, 1)
  assert.equal(manifest.cues[0].outputSeconds, 2 / 24)
  for (const [frame, obs] of observations.entries()) {
    assert.equal(obs.states[0].position[0], frame - 2)
    assert.equal(obs.reads.length, frame >= 2 ? 2 : 1)
    assert.ok(obs.reads.every((r) => r.indices.length === 1 && r.indices[0] === 0))
    if (frame) assert.equal(obs.manifest, undefined)
    const im = PNG.sync.read(
      readFileSync(join(first.frames.dir, 'frame_' + String(frame + 1).padStart(6, '0') + '.png'))
    )
    for (const y of [12, 40])
      for (let i = 0; i < 4; i++) {
        const red = im.data[(y * im.width + 16 + i * 16) * 4]
        assert.equal(red, i === frame && (y === 12 || frame >= 2) ? 243 : 0)
      }
  }
  world.plays[0].segments[0].rate = 9
  const changed = await build()
  assert.notEqual(artifact.hostHtmlDigest, changed.artifact.hostHtmlDigest)
  assert.equal(compiled.plays[0].segments[0].rate, 18)
  writeFileSync(join(changed.artifact.workDir, 'vendor/world-mount.min.js'), '')
  assert.throws(() => findCapabilities({ artifact: changed.artifact, instancePath: 'wide' }), /E_CAPABILITY_STALE/)
})

test('编译拒绝无效引用、失配声音、源窗、版本条件和无交集的读者', async () => {
  const { build, world } = project()
  const valid = structuredClone(world)
  for (const edit of [
    (w) => (w.sounds[0].asset = 'other.wav'),
    (w) => w.sources[0].surfaceIds.push('tank'),
    (w) => w.sources[0].readers.push(w.sources[0].readers[0]),
    (w) => (w.sources[0].readers[1].playbackId = 'missing'),
    (w) => (w.plays[0].segments[0].outputFrames[1] = 2),
    (w) => (w.sources[0].producer.instance = 'deleted'),
    (w) => w.sources[0].requireReplay.push('pixels'),
    (w) => (w.plays[0].segments[0].rate = 19),
    (w) => w.plays.push(w.plays[0])
  ]) {
    Object.assign(world, structuredClone(valid))
    edit(world)
    await assert.rejects(build(), /E_WORLD_DEFINITION/)
  }
})
