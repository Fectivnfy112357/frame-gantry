import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { copyFileSync, mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { compileAssembly } from '@framegantry/compiler'
import { buildHyperframesArgv, queryWorld, renderArtifact, requestDelivery } from '@framegantry/runtime'
import { postprocess } from '@framegantry/postprocess'

function panelModel() {
  const bytes = Buffer.from(
    new Float32Array([-2, -0.7, -1, 2, -0.7, -1, 0, -0.4, -1, 0, 0, 1, 0, 0, 1, 0, 0, 1]).buffer
  )
  return Buffer.from(
    JSON.stringify({
      asset: { version: '2.0' },
      buffers: [{ byteLength: bytes.length, uri: 'data:application/octet-stream;base64,' + bytes.toString('base64') }],
      bufferViews: [0, 36].map((byteOffset) => ({ buffer: 0, byteOffset, byteLength: 36 })),
      accessors: [
        { bufferView: 0, componentType: 5126, count: 3, type: 'VEC3', min: [-2, -0.7, -1], max: [2, -0.4, -1] },
        { bufferView: 1, componentType: 5126, count: 3, type: 'VEC3' }
      ],
      meshes: [{ primitives: [{ attributes: { POSITION: 0, NORMAL: 1 } }] }],
      nodes: [{ name: 'rail', mesh: 0 }],
      scenes: [{ nodes: [0] }],
      scene: 0
    })
  )
}

const save = (dir, path, value) => writeFileSync(join(dir, path), JSON.stringify(value, null, 2))
const theme = {
  id: 'night',
  primitives: {},
  semantic: {
    'color.surface': '#142036',
    'color.accent': '#ffb642',
    'color.text': '#edfcff',
    'color.marker': '#ff49da',
    'color.muted': '#243857',
    'type.family.body': 'monospace',
    'color.success': '#73ff74',
    'color.drop': '#30ffff',
    'color.rail': '#9aabb3',
    'color.water': '#157ab9',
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

export { declare, theme }
function declare(root, name, three, inputs, results, assets = {}, sourceURL = new URL(name + '.ts', import.meta.url)) {
  const kind = three ? 'shot' : 'effect'
  const dir = join(root, 'components', kind + 's', name)
  mkdirSync(join(dir, 'src'), { recursive: true })
  const ref = { id: kind + '.' + name, version: '1.0.0' }
  save(dir, 'manifest.json', {
    ...ref,
    manifestVersion: '1.2.0',
    granularity: kind,
    modality: three ? 'three' : 'dom',
    inputs: inputs.map((input) => ({ ...input, required: true })),
    children: null,
    timing: {},
    acceptance: {},
    failureHints: {},
    license: { source: 'local drawing and tone', license: 'MIT', redistributable: true },
    randomness: { usesSeed: three },
    themeTokens: {
      consumes: three
        ? Object.keys(theme.semantic)
        : ['color.text', 'color.marker', 'color.surface', 'type.family.body'],
      optional: []
    },
    capabilities: { requiresThree: three, requiresWebGL: three, requiresPixi: false, perFrameRender: three },
    drawContract: { perFrameRender: three, awaitReady: true, deterministic: true },
    assets: Object.entries(assets).map(([path, data]) => {
      writeFileSync(join(dir, path), data)
      return {
        path,
        kind: path.endsWith('.wav')
          ? 'audio'
          : path.endsWith('.hdr')
            ? 'environment'
            : path.endsWith('.png')
              ? 'texture'
              : 'model',
        bytes: data.length,
        required: true,
        sha256: createHash('sha256').update(data).digest('hex')
      }
    })
  })
  save(dir, 'src/domain-results.json', results)
  copyFileSync(sourceURL, join(dir, 'src/index.ts'))
  return ref
}

export function project(toolchainRoot, options = {}) {
  const {
    narrow = false,
    style = 'primitive',
    panel = 'board',
    second = false,
    overlap = false,
    replay = false,
    show = 'all',
    offset = -26
  } = options
  const base = join(toolchainRoot, 'out/scene')
  mkdirSync(base, { recursive: true })
  const root = mkdtempSync(join(base, 'views-'))
  const sound = execFileSync('ffmpeg', [
    '-hide_banner',
    '-loglevel',
    'error',
    '-f',
    'lavfi',
    '-i',
    'sine=f=880:d=0.032:r=48000',
    '-f',
    'wav',
    'pipe:1'
  ])
  if (options.rows) return rows(root, toolchainRoot, sound, options)
  if (options.slope) return slope(root, toolchainRoot, options)
  if (options.soundOnly) {
    const component = declare(
      root,
      'audio',
      false,
      [{ name: 'keys', type: 'series', maxItems: 2 }],
      {},
      { 'impact.wav': sound }
    )
    const assembly = {
      assemblyVersion: 'qpa/1.1.0',
      composition: { id: 'sound', width: 128, height: 72, fps: 24, durationFrames: 8, seed: 7 },
      theme: { base: theme.id },
      components: [
        {
          path: 'source',
          stage: 'dom',
          component,
          slots: {
            keys: [
              { frame: 0, position: [-8, 0, 0] },
              { frame: 360, position: [4, 0, 0] }
            ]
          }
        }
      ]
    }
    const world = {
      id: 'sound',
      surfaces: [{ id: 'tank', min: [0, -1, -1], max: [1, 1, 1], velocity: [0, 0, 0] }],
      sources: [
        {
          object: 'needle',
          producer: { instance: 'source', key: 'needle' },
          readers: [],
          stepsPerSecond: 120,
          sourceSeconds: [0, 3],
          surfaceIds: ['tank'],
          requireReplay: ['events']
        }
      ],
      plays: [
        {
          object: 'needle',
          clip: 'cross',
          playbackId: 'once',
          segments: [{ outputFrames: [0, 8], sourceStartSeconds: 23 / 12, rate: 1 }]
        }
      ],
      sounds: [{ object: 'needle', track: 'contact', surfaceId: 'tank', asset: 'impact.wav', gain: 1 }]
    }
    return { root, toolchainRoot, assembly, theme, world }
  }
  const view = declare(
    root,
    'view',
    true,
    [
      { name: 'style', type: 'enum', enum: ['primitive', 'native'] },
      { name: 'panel', type: 'enum', enum: ['board', 'local', 'model', 'borrowed'] },
      { name: 'sources', type: 'series', maxItems: 2 },
      { name: 'show', type: 'enum', enum: ['all', 'probe'] },
      { name: 'depth', type: 'number', range: [1, 20] },
      { name: 'archive', type: 'enum', enum: ['yes', 'no'] },
      { name: 'ruler', type: 'enum', enum: ['yes', 'no'] }
    ],
    { outputs: { screen: { kind: 'screenProjection', objectIds: ['tip'] } } },
    { 'impact.wav': sound, ...(panel === 'model' ? { 'rail.gltf': panelModel() } : {}) }
  )
  const label = declare(
    root,
    'label',
    false,
    [
      { name: 'offset', type: 'number', range: [-70, 70] },
      { name: 'title', type: 'text', maxLength: 10 }
    ],
    { inputs: { anchor: { kind: 'screenProjection', required: true } } }
  )
  const objects = second ? ['needle', 'weight'] : ['needle']
  const views = ['wide', 'close']
  const durationFrames = replay ? 570 : overlap ? 504 : 426
  const components = views.flatMap((path, i) => {
    const startFrame = i ? 360 : 282
    const layout = {
      rect: { x: i * 320, y: 0, w: 320, h: 180 },
      startFrame,
      durationFrames: durationFrames - startFrame
    }
    const sources = objects.map((key, j) => ({
      key,
      copies: overlap && !j ? 2 : 1,
      ...(!i
        ? {
            keys: [
              { frame: 0, position: j ? [1, 0.56, 0] : [-8, 0, 0] },
              { frame: 360, position: j ? [-1, 0.56, 0] : [4, 0, 0] }
            ]
          }
        : {})
    }))
    return [
      {
        ...layout,
        path,
        stage: 'three',
        component: view,
        slots: {
          sources,
          depth: i ? 2.2 : overlap ? 10 : 5,
          style,
          panel,
          show,
          archive: options.archive ? 'yes' : 'no',
          ruler: options.ruler ? 'yes' : 'no'
        }
      },
      {
        ...layout,
        path: path + '-label',
        stage: 'dom',
        component: label,
        slots: { offset: i ? offset : -26, title: path.toUpperCase() },
        resultRefs: { anchor: { instancePath: path, objectId: 'tip', resultName: 'screen' } }
      }
    ]
  })
  const composition = { id: 'tank', width: 640, height: 180, fps: 24, durationFrames, seed: 7 }
  const assembly = {
    assemblyVersion: 'qpa/1.1.0',
    composition,
    theme: { base: theme.id },
    components,
    entities: [{ name: 'probe', instance: 'wide', additionalInstances: ['close'], appearance: {} }]
  }
  const play = (object, playbackId, from) => ({
    object,
    playbackId,
    clip: 'cross',
    segments: [{ outputFrames: [from, from + 144], sourceStartSeconds: 0, rate: 0.5 }]
  })
  const world = {
    id: 'lab',
    surfaces: [{ id: 'tank', min: [narrow ? 0.01 : 0, -1, -1], max: [narrow ? 0.02 : 1, 1, 1], velocity: [0, 0, 0] }],
    sources: objects.map((object, j) => ({
      object,
      ...(!j ? { entity: 'probe' } : {}),
      producer: { instance: 'wide', key: object },
      readers: views.flatMap((instance) => [
        { instance, key: object },
        ...(!j ? [{ instance: instance + '-label', key: 'readout' }] : [])
      ]),
      stepsPerSecond: 120,
      sourceSeconds: [0, 3],
      surfaceIds: ['tank'],
      requireReplay: ['time', 'state', 'events']
    })),
    plays: objects.map((object) => play(object, 'first', 282)),
    sounds: [{ object: 'needle', track: 'contact', surfaceId: 'tank', asset: 'impact.wav', gain: 1 }]
  }
  if (overlap || replay) world.plays.push(play('needle', 'second', overlap ? 360 : 426))
  return { root, toolchainRoot, assembly, theme, world }
}

function rows(root, toolchainRoot, sound, { rename, reverseEvents, changed }) {
  const component = declare(
    root,
    'row',
    false,
    [
      { name: 'keys', type: 'series', maxItems: 2 },
      { name: 'row', type: 'number', range: [0, 54] }
    ],
    {},
    { 'impact.wav': sound }
  )
  const objects = ['rod', rename ? 'slider' : 'spring']
  const components = objects.map((path, i) => ({
    component,
    path,
    stage: 'dom',
    slots: {
      row: i ? 42 : 8,
      keys: [
        { frame: 0, position: [-8, i * 0.25, 0] },
        { frame: 360, position: [i && changed ? 5 : 4, i * 0.25, 0] }
      ]
    }
  }))
  const sources = objects.map((object) => ({
    object,
    producer: { instance: object, key: 'path' },
    readers: [{ instance: object, key: 'read' }],
    stepsPerSecond: 120,
    sourceSeconds: [0, 3],
    surfaceIds: ['pool'],
    requireReplay: ['time', 'state', 'events']
  }))
  const sign = reverseEvents ? -1 : 1
  const segments = [
    { outputFrames: [0, 3], sourceStartSeconds: 2 - sign * 0.375, rate: sign },
    { outputFrames: [3, 6], sourceStartSeconds: 2 - sign * 0.25, rate: 2 * sign },
    { outputFrames: [6, 9], sourceStartSeconds: 2, rate: 0 },
    { outputFrames: [9, 15], sourceStartSeconds: 2, rate: 0.5 * sign }
  ].map((s) => ({ ...s, ...(reverseEvents ? { reverseEvents } : {}) }))
  const plays = objects.map((object) => ({ object, clip: 'path', playbackId: 'once', segments }))
  if (rename) {
    components.reverse()
    sources.reverse()
    plays.reverse()
  }
  const assembly = {
    assemblyVersion: 'qpa/1.1.0',
    composition: { id: 'rows', width: 128, height: 72, fps: 24, durationFrames: 15, seed: 7 },
    theme: { base: theme.id },
    components
  }
  const world = {
    id: 'stage',
    surfaces: [{ id: 'pool', min: [0, -1, -1], max: [1, 1, 1], velocity: [0, 0, 0] }],
    sources,
    plays,
    sounds: [{ object: 'rod', track: 'contact', surfaceId: 'pool', asset: 'impact.wav', gain: 1 }]
  }
  return { root, toolchainRoot, assembly, theme, world }
}

function slope(root, toolchainRoot, { slope, raise = 0, limit = 2, fault = 'none' }) {
  const view = declare(
    root,
    'slope',
    true,
    [
      { name: 'kind', type: 'enum', enum: ['elevation', 'triangles', 'mounted'] },
      { name: 'track', type: 'enum', enum: ['yes', 'no'] },
      { name: 'limit', type: 'number', range: [1, 2] },
      { name: 'fault', type: 'enum', enum: ['none', 'wrong', 'stale', 'camera', 'parent', 'writer'] },
      { name: 'heights', type: 'series', maxItems: 81 }
    ],
    { outputs: { screen: { kind: 'screenProjection', objectIds: ['tip'] } } }
  )
  const mark = declare(root, 'mark', false, [], { inputs: { anchor: { kind: 'screenProjection', required: true } } })
  const heights = Array.from({ length: 81 }, (_, i) => ((i % 9) - 4) / 4 + (i === 31 ? raise : 0))
  const views = ['tracking', 'front']
  const components = views.flatMap((path, i) => {
    const common = { startFrame: 0, durationFrames: 48, rect: { x: i * 320, y: 0, w: 320, h: 180 } }
    return [
      {
        ...common,
        path,
        stage: 'three',
        component: view,
        slots: {
          kind: slope,
          track: i ? 'no' : 'yes',
          limit,
          heights: heights.map((h, n) => h + (fault === 'wrong' && i && n === 31 ? 0.5 : 0)),
          fault
        }
      },
      {
        ...common,
        path: path + '-mark',
        stage: 'dom',
        component: mark,
        slots: {},
        resultRefs: { anchor: { instancePath: path, objectId: 'tip', resultName: 'screen' } }
      }
    ]
  })
  const assembly = {
    assemblyVersion: 'qpa/1.1.0',
    composition: { id: 'slope', width: 640, height: 180, fps: 24, durationFrames: 48, seed: 47 },
    theme: { base: theme.id },
    components
  }
  const world = {
    id: 'slope',
    surfaces: [],
    sources: [
      {
        object: 'probe',
        producer: { instance: 'tracking', key: 'guide' },
        readers: views.map((instance) => ({
          instance,
          key: 'pose',
          ...(instance === 'front' ? { support: true } : {})
        })),
        stepsPerSecond: 120,
        sourceSeconds: [0, 2],
        surfaceIds: [],
        requireReplay: ['time', 'state', 'events']
      }
    ],
    plays: [
      {
        object: 'probe',
        clip: 'guide',
        playbackId: 'once',
        segments: [{ outputFrames: [0, 48], sourceStartSeconds: 0, rate: 1 }]
      }
    ]
  }
  return { root, toolchainRoot, assembly, world, theme }
}

export async function capture(input, start = 376, end = 385) {
  const { root, toolchainRoot, assembly, world, theme } = input
  const { width, height, fps } = assembly.composition
  const outDir = mkdtempSync(join(root, 'build-'))
  save(outDir, 'input.json', { assembly, theme, world, shotEffects: input.shotEffects })
  const { artifact, plan } = await compileAssembly(assembly, {
    shotEffects: input.shotEffects,
    subframe: input.exposure !== undefined,
    root,
    toolchainRoot,
    world,
    theme,
    themeId: theme.id,
    outDir
  })
  const buildArgv = (range) =>
    buildHyperframesArgv({
      compositionFile: artifact.entry,
      outDir: join(outDir, 'frames'),
      compositionWidth: width,
      compositionHeight: height,
      fps,
      workers: 1,
      envDrift: false,
      range
    })
  const result = await renderArtifact(artifact, plan, {
    root: toolchainRoot,
    outDir,
    argv: buildArgv(),
    workers: 1,
    envDrift: false,
    selfCompare: false,
    exposure: input.exposure,
    buildArgv,
    segments: input.segments ?? [{ index: 0, start, end, frames: end - start + 1 }]
  })
  if (!result.runId || result.first.frames.count !== end - start + 1) throw Error('missing capture ' + outDir)
  const { runId } = result
  const read = (filter) => queryWorld(outDir, { runId, ...filter })
  const settings = {
    encodeSpec: { ...plan.encodeSpec, streamLayout: 'video+audio' },
    target: { lufs: null, truePeakDbtp: null }
  }
  const request = input.delivery
    ? requestDelivery(outDir, { runId, ...settings })
    : {
        framesDir: result.first.frames.dir,
        fps,
        audio: null,
        audioTracks: result.audioTracks,
        outFile: join(outDir, 'views.mp4'),
        ...settings
      }
  const movie = await postprocess(request)
  save(outDir, 'receipt.json', { runId, mediaPath: movie.mediaPath })
  return { artifact, result, read, outDir, movie, request }
}
