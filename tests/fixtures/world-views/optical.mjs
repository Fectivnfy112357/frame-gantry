import { mkdirSync, mkdtempSync } from 'node:fs'
import { join } from 'node:path'
import { declare, theme } from './project.mjs'
import { PNG } from 'pngjs'

function datum(kind) {
  const image = new PNG({ width: 32, height: 32 })
  for (let y = 0; y < 32; y++)
    for (let x = 0; x < 32; x++) {
      const k = (x + 32 * y) * 4
      const r = Math.hypot((x - 15.5) / 16, (y - 15.5) / 16)
      const value =
        kind === 'film'
          ? [0, Math.round(255 * Math.min(1, r)), 0, 255]
          : kind === 'north'
            ? [128, 255, 255, 255]
            : [255, 128, 255, 255]
      image.data.set(value, k)
    }
  return PNG.sync.write(image)
}

function reflection() {
  const image = Buffer.alloc(128 * 64 * 4)
  for (let y = 0; y < 64; y++)
    for (let x = 0; x < 128; x++) {
      const k = (y * 128 + x) * 4
      image.set(x % 64 < 6 && y < 36 ? [211, 225, 244, 129] : [96, 132, 171, 125], k)
    }
  return Buffer.concat([Buffer.from('#?RADIANCE\nFORMAT=32-bit_rle_rgbe\n\n-Y 64 +X 128\n'), image])
}

export function studio(options = {}) {
  const {
    kind = 'sweep',
    style = 'metal',
    shape = 'sphere',
    width = 320,
    height = 180,
    fps = 24,
    angle = 0,
    tilt = 0,
    shadow = 'no',
    yaw = [-35, 35],
    gain = 3,
    roughness = 0.16
  } = options
  const toolchainRoot = process.cwd()
  const base = join(toolchainRoot, 'out/scene')
  mkdirSync(base, { recursive: true })
  const root = mkdtempSync(join(base, 'studio-'))
  const component = declare(
    root,
    'optical',
    true,
    [
      { name: 'shape', type: 'enum', enum: ['sphere', 'cylinder', 'plane', 'box'] },
      {
        name: 'style',
        type: 'enum',
        enum: [
          'metal',
          'glass',
          'frost',
          'film',
          'clear',
          'screen',
          'plain',
          'legacy',
          'modelGlass',
          'theme',
          'both',
          'clearGlass',
          'filmGlass',
          'coatedGlass'
        ]
      },
      { name: 'angle', type: 'number', range: [-90, 90] },
      { name: 'tilt', type: 'number', range: [-90, 90] },
      { name: 'rackDegrees', type: 'number', range: [-90, 90] },
      { name: 'shadow', type: 'enum', enum: ['yes', 'no'] },
      { name: 'data', type: 'enum', enum: ['none', 'east', 'north', 'film'] },
      { name: 'environment', type: 'enum', enum: ['yes', 'no'] },
      { name: 'eye', type: 'number', range: [-60, 60] },
      { name: 'stage', type: 'enum', enum: ['sweep', 'studio', 'rim', 'shaft', 'off'] }
    ],
    {},
    {
      ...(options.data ? { 'control.png': datum(options.data) } : {}),
      ...(options.environment ? { 'studio.hdr': reflection() } : {})
    }
  )
  const assembly = {
    assemblyVersion: 'qpa/1.1.0',
    composition: { id: 'sample', width, height, fps, durationFrames: fps, seed: 11 },
    theme: { base: theme.id },
    components: [
      {
        path: 'sample',
        stage: 'three',
        component,
        startFrame: 0,
        durationFrames: fps,
        rect: { x: 0, y: 0, w: width, h: height },
        slots: {
          style,
          shape,
          angle,
          tilt,
          rackDegrees: options.rackDegrees ?? 0,
          shadow,
          stage: kind,
          data: options.data ?? 'none',
          environment: options.environment ? 'yes' : 'no',
          eye: options.eye ?? 0
        }
      }
    ]
  }
  const world = {
    id: 'stage',
    surfaces: [],
    sources: [
      {
        object: 'target',
        producer: { instance: 'sample', key: 'guide' },
        readers: [{ instance: 'sample', key: 'pose' }],
        stepsPerSecond: 120,
        sourceSeconds: [0, 1],
        surfaceIds: [],
        requireReplay: ['time', 'state', 'events']
      }
    ],
    plays: [
      {
        object: 'target',
        clip: 'motion',
        playbackId: 'once',
        segments: [{ outputFrames: [0, fps], sourceStartSeconds: 0, rate: 1 }]
      }
    ]
  }
  const limits = {
    residentBytes: 128 * 1024 * 1024,
    scratchBytes: 64 * 1024 * 1024,
    vertices: 100000,
    indices: 200000,
    points: 20
  }
  const track = (a, b = a) => [
    { frame: 0, value: a, ease: 'linear' },
    ...(options.rackDegrees ? [{ frame: (5 * fps) / 24, value: a + ((b - a) * 5) / 24, ease: 'linear' }] : []),
    { frame: fps, value: b, ease: 'linear' }
  ]
  const scope = { instance: 'sample', span: [0, fps] }
  const lamp = {
    ...scope,
    target: { instance: 'sample', id: 'target', kind: 'point' },
    frameOfReference: options.space ?? 'world',
    tint: { key: 'color.text', as: 'srgb' },
    gain: track(gain),
    id: 'main'
  }
  const lamps =
    kind === 'off'
      ? []
      : kind === 'sweep'
        ? [{ ...lamp, kind, distance: 4, width: options.cardWidth ?? 0.5, height: 3, yawDeg: track(...yaw) }]
        : kind === 'rim'
          ? [{ ...lamp, kind, distance: 4, yawDeg: track(130), pitchDeg: track(12), shadow: true }]
          : [
              {
                ...lamp,
                kind: 'studio',
                keyDirection: options.direction ?? [1, 0.5, 1],
                sourceRange: [3, 6],
                fillRatio: options.fill ?? 0.4,
                rimRatio: 0.25,
                keyShadow: kind === 'shaft'
              }
            ]
  if (kind === 'shaft')
    lamps.push({
      ...scope,
      kind,
      source: { id: 'main', role: 'key' },
      bounds: [
        [-2, -1, -1],
        [2, 1, 1]
      ],
      density: options.density ?? 0.3,
      steps: options.steps ?? 16
    })
  const semantic = {
    ...theme.semantic,
    'material.roughness': String(roughness),
    'material.metalness': '1',
    'material.ior': '1.5',
    'material.zero': '0',
    'material.thickness': String(options.thickness ?? 0.5),
    'material.diffusion': String(options.diffusion ?? 0.6),
    'material.radians': String((angle * Math.PI) / 180),
    'material.coat': '1',
    'material.film': String(options.film ?? 1),
    'material.short': '310',
    'material.long': '610'
  }
  if (style === 'theme') {
    semantic['material.transmission'] = '1'
    semantic['material.metalness'] = '0'
  }
  return { root, toolchainRoot, assembly, theme: { ...theme, semantic }, world, shotEffects: { limits, lamps } }
}
