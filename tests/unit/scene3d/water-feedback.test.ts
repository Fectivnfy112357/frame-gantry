import test from 'node:test'
import assert from 'node:assert/strict'
import * as T from 'three'
import { install } from '../../../packages/engine/scene3d/src/vendor-entry.ts'
import { createDomainMount } from '../../../packages/engine/compiler/src/domain-mount.ts'
import type { DomainContact } from '@framegantry/schema'
import { fixtureTheme } from '../../helpers/engine-fixtures.ts'

const instancePath = 'shot/test'
const fps = 24
const frames = 120
const camera = {
  type: 'path',
  points: [
    [0, 2, 5],
    [1, 2, 5]
  ],
  lookAt: [0, 1, 0],
  ease: 'linear'
}
const sky = { kind: 'gradient', zenith: 'color.surface', horizon: 'color.accent', sun: { elevation: 30, azimuth: 90 } }
const clock = (seconds: number) => ({
  fps,
  projectSeconds: 2.5 + seconds,
  instanceStartFrame: 60,
  localFrame: seconds * fps,
  validFrames: frames
})
const terrain = {
  size: [6, 6],
  segments: 8,
  heightScale: 0.12,
  seed: 19,
  colorBand: { low: 'color.muted', mid: 'color.accent', high: 'color.surface' }
}
const plant = (fromSeconds: number, toSeconds: number, x: number, z: number) => ({
  fromSeconds,
  toSeconds,
  ground: [x, 2, z]
})
const gait = {
  id: 'walker',
  height: 1.62,
  fromSeconds: 0.25,
  toSeconds: 1.75,
  terrain,
  root: { from: [0, 0.9, -0.14], to: [0, 0.9, 0.32], yaw: 0 },
  rayDistance: 3,
  lift: 0.09,
  feet: {
    left: [plant(0.25, 0.5, -0.085, -0.2), plant(1, 1.75, -0.085, 0.27)],
    right: [plant(0.25, 1, 0.085, -0.03), plant(1.375, 1.75, 0.085, 0.43)]
  }
}
const pieces = {
  materials: { wood: { kind: 'wood', color: 'color.warning' } },
  groups: [
    {
      id: 'carrier',
      from: [0, 9.81 / 8, 0],
      to: [(frames - 1) / fps, 9.81 / 8, 0],
      parts: [
        { kind: 'box', at: [0, -0.125, 0], size: [1, 0.25, 1], material: 'wood', topAnchors: { landing: [0, 0] } }
      ]
    }
  ]
}
const drops = [
  {
    id: 'sample',
    support: { instancePath, objectId: 'carrier', resultName: 'landing' },
    model: {
      materials: { shell: { base: 'color.success' } },
      nodes: [{ id: 'body', type: 'box', size: [0.16, 0.18, 0.16], material: 'shell' }]
    },
    offset: [-0.1, 0, 0],
    fromSeconds: 0.1,
    releaseSeconds: 0.5,
    toSeconds: 4.5
  }
]

async function runWater(
  level: number,
  action: (result: {
    take: any
    scene: any
    sound: DomainContact[][]
    spheres: () => number
    released: () => number
    releasedPaint: () => number
  }) => void,
  options: { omitSprayColor?: boolean; failMesh?: boolean; dryFloor?: boolean; miss?: boolean } = {}
) {
  const scene = new T.Scene()
  const sound: DomainContact[][] = []
  let allocated = 0
  let released = 0
  let releasedPaint = 0
  // Only the exact spray sphere dimensions are counted; gait may allocate other shapes.
  const probe = {
    ...T,
    SphereGeometry: class extends T.SphereGeometry {
      constructor(...args: ConstructorParameters<typeof T.SphereGeometry>) {
        super(...args)
        if (args[0] === 0.01 && args[1] === 7 && args[2] === 5) {
          allocated++
          this.addEventListener('dispose', () => released++)
        }
      }
    },
    InstancedMesh: class extends T.InstancedMesh {
      constructor(...args: ConstructorParameters<typeof T.InstancedMesh>) {
        const geometry = args[0] as { parameters?: { radius: number; widthSegments: number } }
        if (options.failMesh && geometry.parameters?.radius === 0.01 && geometry.parameters?.widthSegments === 7) {
          const paint = args[1] as { addEventListener(event: 'dispose', listen: () => void): void }
          paint.addEventListener('dispose', () => releasedPaint++)
          throw Error('native spray mesh probe failed')
        }
        super(...args)
      }
    }
  }
  const domain = createDomainMount([
    {
      instancePath,
      declaredPath: instancePath,
      pointer: '/components/0/solve',
      solve: { level: 'L0' }
    }
  ])
  const theme = {
    ...fixtureTheme().semantic,
    'material.roughness': '0.6',
    'material.metalness': '0',
    'light.shadow.softness': '0.35'
  }
  if (options.omitSprayColor) Reflect.deleteProperty(theme, 'color.text')
  try {
    const kit = install({ THREE: probe }).bind(theme, {
      instancePath,
      readScene: () => scene,
      stageContactSound: (_asset: string, _gain: number, events: DomainContact[]) => sound.push(events)
    })
    const take = kit.direct(
      {
        instancePath,
        instanceSeed: 7,
        scene,
        camera: new T.PerspectiveCamera(),
        onBeforePaintFromView() {},
        fps,
        frames,
        clock: clock(0),
        domain: domain.forInstance(instancePath)
      },
      {
        camera,
        sky,
        pieces,
        ...(options.dryFloor
          ? {
              contactFloor: {
                id: 'finite-floor',
                level: 0,
                size: [6, 4],
                wetness: {
                  radius: 0.31,
                  lifetimeSeconds: 0.42,
                  resolution: [28, 20],
                  dry: 'color.warning',
                  wet: 'color.accent'
                }
              }
            }
          : { cast: { gait }, water: { angularSpeed: 1.44, size: [6, 4], level, color: 'color.accent' } }),
        drops: options.miss ? [{ ...drops[0]!, offset: [5, 0, 0] }] : drops,
        spray: { count: 4, radius: 0.01 },
        contactSound: { asset: 'assets/contact.wav', gain: 0.7 }
      }
    )
    if (options.failMesh || (options.omitSprayColor && !options.miss))
      await assert.rejects(
        domain.prepare(),
        options.failMesh ? /native spray mesh probe failed/ : /E_MODEL_TOKEN_MISSING.*color.text/
      )
    else await domain.prepare()
    action({
      take,
      scene,
      sound,
      spheres: () => allocated,
      released: () => released,
      releasedPaint: () => releasedPaint
    })
  } finally {
    await domain.dispose()
  }
}

test('the adopted terrain admits one wet contact to water, splash and staged sound, and none below solid', async () => {
  // The ball starts at g/8 at .5s with one metre/second horizontal speed.
  for (const [level, wet] of [
    [0.3, true],
    [-0.2, false]
  ] as const) {
    const seconds = 0.5 + Math.sqrt((9.81 / 8 - level) / 4.905)
    const x = seconds - 0.1
    await runWater(level, ({ take, scene, sound, spheres }) => {
      take.setFrame(clock(seconds + 0.02))
      scene.updateMatrixWorld(true)
      const ground = scene.getObjectByName('terrain')
      const y = new T.Raycaster(new T.Vector3(x, 2, 0), new T.Vector3(0, -1, 0)).intersectObject(ground)[0]!.point.y
      assert.equal(level > y, wet)
      const water = scene.getObjectByName('water')
      const waves = water.material.uniforms.uImpacts?.value.filter((wave: { z: number }) => wave.z >= 0) ?? []
      const splash: { count: number } | undefined = scene.children.find(
        (node: { isInstancedMesh: boolean; geometry?: { parameters?: { radius: number } } }) =>
          node.isInstancedMesh && node.geometry?.parameters?.radius === 0.01
      )
      if (wet) {
        assert.equal(take.impacts.length, 1)
        const [contact] = take.impacts
        assert.ok(Math.abs(contact.seconds - seconds) < 1e-13)
        assert.deepEqual(sound, [[contact]])
        assert.equal(spheres(), 1)
        assert.equal(splash?.count, 4)
        assert.equal(waves.length, 1)
        assert.ok(Math.abs(waves[0].x - contact.worldPoint[0]) < 1e-13)
      } else {
        assert.deepEqual(take.impacts, [])
        assert.deepEqual(sound.flat(), [])
        assert.equal(spheres(), 0)
        assert.equal(splash, undefined)
        assert.deepEqual(waves, [])
      }
    })
  }
})

test('missing splash color and empty prepared supply allocate no sphere; failed mesh releases both inputs', async () => {
  for (const miss of [false, true]) {
    await runWater(
      0,
      ({ spheres, released }) => {
        assert.equal(spheres(), 0)
        assert.equal(released(), 0)
      },
      { omitSprayColor: true, dryFloor: true, miss }
    )
  }
  await runWater(
    0.3,
    ({ spheres, released, releasedPaint }) => {
      assert.equal(spheres(), 1)
      assert.equal(released(), 1)
      assert.equal(releasedPaint(), 1)
    },
    { failMesh: true }
  )
})
