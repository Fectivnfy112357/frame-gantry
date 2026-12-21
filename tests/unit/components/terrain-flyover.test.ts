import assert from 'node:assert/strict'
import test from 'node:test'
import * as T from 'three'
import { install } from '../../../packages/engine/scene3d/src/vendor-entry.ts'

test('flyover samples one enrolled surface directory and retains actual cell-top clearance during seek', async () => {
  const { default: flyover } = (await import(
    new URL('../../../components/shots/terrain-flyover/src/index.ts', import.meta.url).href
  )) as { default: { mount(el: object, opts: unknown): void; drawAt(ctx: unknown): void } }
  const scene = new T.Scene()
  const camera = new T.PerspectiveCamera()
  const el = {}
  const sdk = install({ THREE: T }).bind({})
  const enrolled: string[][] = []
  const queried: string[] = []
  type Ray = { origin: [number, number, number]; direction: [number, number, number]; maxDistance: number }
  const material = new T.MeshStandardMaterial()
  flyover.mount(el, {
    three: T,
    scene,
    camera,
    material: () => material,
    light(kind: 'key' | 'fill' | 'ambient') {
      const light = kind === 'ambient' ? new T.AmbientLight() : new T.DirectionalLight()
      scene.add(light)
      return light
    },
    scene3d: {
      geom: {
        query(declarations: { surfaceId: string; mesh: InstanceType<typeof T.Mesh> }[]) {
          enrolled.push(declarations.map(({ surfaceId }) => surfaceId))
          const bound = sdk.geom.query(declarations)
          return {
            ray(ray: Ray, id: string) {
              queried.push(id)
              return bound.ray(ray, id)
            }
          }
        }
      }
    }
  })
  assert.equal(enrolled.length, 1)
  assert.equal(new Set(enrolled[0]).size, 81)
  assert.deepEqual(queried, enrolled[0])

  const cells = (scene.children as InstanceType<typeof T.Object3D>[]).filter(
    (node): node is InstanceType<typeof T.Mesh> => node instanceof T.Mesh && node.geometry instanceof T.BoxGeometry
  )
  const top = Math.max(...cells.map((mesh) => new T.Box3().setFromObject(mesh).max.y))
  assert.ok(Math.abs(camera.position.y - Math.max(1.35, top + 0.35)) < 1e-12)

  const at = (seconds: number, fps: number) => {
    flyover.drawAt({ el, clock: { localFrame: seconds * fps, fps } })
    return { p: camera.position.toArray(), z: cells.map((c) => c.position.z) }
  }
  const cold = at(1.5, 24)
  at(0.1, 24)
  assert.deepEqual(at(1.5, 60), cold)
  assert.ok(cold.p[1]! > top)
  assert.equal(enrolled.length, 1)
  assert.equal(queried.length, 81)
})
