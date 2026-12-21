import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync } from 'node:fs'
import { join } from 'node:path'
import { capture, declare, theme } from '../world-views/project.mjs'

export async function showcase(name, modes, layout, segment = false, fps = 24) {
  const toolchainRoot = process.cwd(),
    base = join(toolchainRoot, 'out/world')
  mkdirSync(base, { recursive: true })
  const root = mkdtempSync(join(base, name + '-'))
  const tone = execFileSync('ffmpeg', [
    '-v',
    'error',
    '-f',
    'lavfi',
    '-i',
    'sine=f=880:d=0.02:r=48000',
    '-f',
    'wav',
    'pipe:1'
  ])
  const component = declare(
    root,
    name,
    true,
    [
      { name: 'layout', type: 'enum', enum: ['wall', 'slope'] },
      { name: 'mode', type: 'enum', enum: modes },
      { name: 'source', type: 'enum', enum: ['yes', 'no'] }
    ],
    {},
    { 'tone.wav': tone },
    new URL(name + '.ts', import.meta.url)
  )
  const views = modes.map((_, i) => 'view-' + i)
  const w = layout === 'wall' ? 208 : 184,
    h = layout === 'wall' ? 140 : 152,
    cols = layout === 'wall' ? 3 : 2
  const components = views.map((path, i) => ({
    component,
    path,
    stage: 'three',
    rect: { x: (i % cols) * w, y: Math.floor(i / cols) * h, w, h },
    slots: { layout, mode: modes[i], source: i ? 'no' : 'yes' }
  }))
  const assembly = {
    assemblyVersion: 'qpa/1.1.0',
    composition: {
      id: name,
      width: cols * w,
      height: Math.ceil(modes.length / cols) * h,
      fps,
      durationFrames: fps / 2,
      seed: 11
    },
    theme: { base: theme.id },
    components
  }
  const world = {
    id: 'stage',
    surfaces: [{ id: 'bell', min: [0, -1, -1], max: [0.5, 1, 1], velocity: [0, 0, 0] }],
    sources: [
      {
        object: 'guide',
        producer: { instance: views[0], key: 'path' },
        readers: views.map((instance) => ({ instance, key: 'time' })),
        stepsPerSecond: 24,
        sourceSeconds: [0, 0.5],
        surfaceIds: ['bell'],
        requireReplay: ['time', 'state', 'events']
      }
    ],
    plays: [
      {
        object: 'guide',
        clip: 'clock',
        playbackId: 'once',
        segments: [{ outputFrames: [0, fps / 2], sourceStartSeconds: 0, rate: 1 }]
      }
    ],
    sounds: [{ track: 'tick', object: 'guide', surfaceId: 'bell', asset: 'tone.wav', gain: 1 }]
  }
  const run = await capture(
    { root, toolchainRoot, theme, world, assembly },
    segment ? fps / 8 : 0,
    segment ? (3 * fps) / 8 : fps / 2 - 1
  )
  return { ...run, w, h, cols }
}
