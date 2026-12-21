import { bindComponentDomains } from '../../../packages/engine/scene3d/src/domains.ts'
import test from 'node:test'
import assert from 'node:assert/strict'
import * as T from 'three'
import { localSecondsOf } from '@framegantry/game'
import { bindCharacter } from '../../../packages/engine/scene3d/src/character/index.ts'
import { environmentOperations } from '../../../packages/engine/scene3d/src/environment/index.ts'

const components = [
  'character',
  'character-action',
  'orbit',
  'prop',
  'product-stage',
  'vehicle',
  'scale-flight',
  'terrain-flyover',
  'sky-environment',
  'water-surface'
]

for (const name of components) {
  test(name + ' 的空间运动在不同项目帧率的同一秒一致', async () => {
    const component = (await import('../../../components/shots/' + name + '/src/index.ts')).default
    const sample = async (fps: number, seconds: number) => {
      const scene = new T.Scene()
      const camera = new T.PerspectiveCamera()
      const el: Record<string, unknown> = {}
      const clock = {
        fps,
        projectSeconds: 2,
        instanceStartFrame: 2 * fps,
        localFrame: 0,
        validFrames: 8 * fps
      }
      await component.mount(el, {
        three: T,
        scene3d: { ...bindComponentDomains(T), environment: environmentOperations, character: bindCharacter(T) },
        scene,
        camera,
        clock,
        material: () => new T.MeshStandardMaterial(),
        light: () => ({ position: { set() {}, copy() {} } }),
        slots: {}
      })
      const time = { ...clock, projectSeconds: 2 + seconds, localFrame: seconds * fps }
      component.drawAt({
        el,
        clock: time,
        frameIndex: time.localFrame,
        primitives: { localSecondsOf },
        slots: {},
        response: null
      })
      const values: number[] = []
      scene.traverse((object: any) =>
        values.push(...object.position.toArray(), ...object.rotation.toArray().slice(0, 3))
      )
      values.push(...camera.position.toArray())
      return values.map((n) => Math.round(n * 1e9) / 1e9)
    }
    const initial = await sample(24, 0)
    const expected = await sample(24, 0.375)
    assert.notDeepEqual(expected, initial, '必须观察到实际运动')
    for (const fps of [30, 60, 120]) assert.deepEqual(await sample(fps, 0.375), expected)
  })
}

for (const name of ['modeldoc', 'asset3d']) {
  test(name + ' 的资产运动按同秒采样，不随帧率变化', async () => {
    const component = (await import('../../../components/shots/' + name + '/src/index.ts')).default
    const camera = new T.PerspectiveCamera()
    const objects = [new T.Group(), new T.Group()]
    const el =
      name === 'modeldoc'
        ? { __modeldoc: { kart: objects[0], mascot: objects[1], camera } }
        : { __asset3d: { root: objects[0], ring: objects[1], camera } }
    const sample = (fps: number, seconds: number) => {
      const clock = {
        fps,
        projectSeconds: 2 + seconds,
        instanceStartFrame: 2 * fps,
        localFrame: fps * seconds,
        validFrames: fps * 8
      }
      component.drawAt({ el, clock, frameIndex: clock.localFrame })
      return objects
        .flatMap((o) => [...o.position.toArray(), ...o.rotation.toArray().slice(0, 3)])
        .concat(camera.position.toArray())
        .map((v) => Math.round(v * 1e9) / 1e9)
    }
    const initial = sample(24, 0)
    const expected = sample(24, 0.375)
    assert.notDeepEqual(expected, initial)
    for (const fps of [30, 60, 120]) assert.deepEqual(sample(fps, 0.375), expected)
  })
}

test('environment shots reject missing bound operations before adding any scene resources', async () => {
  for (const [name, failure] of [
    ['water-surface', /E_WATER_PHASE_BINDING/],
    ['sky-environment', /E_WIND_FIELD_BINDING/]
  ] as const) {
    const component = (await import('../../../components/shots/' + name + '/src/index.ts')).default
    const scene = new T.Scene()
    const el = {}
    assert.throws(
      () =>
        component.mount(el, {
          three: T,
          scene,
          camera: new T.PerspectiveCamera(),
          material: () => {
            throw new Error('must not allocate material before environment binding')
          }
        }),
      failure
    )
    assert.equal(scene.children.length, 0)
  }
})
