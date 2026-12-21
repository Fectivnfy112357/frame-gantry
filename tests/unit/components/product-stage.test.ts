import assert from 'node:assert/strict'
import test from 'node:test'
import * as T from 'three'
import productStage from '../../../components/shots/product-stage/src/index.ts'
import { install } from '../../../packages/engine/scene3d/src/vendor-entry.ts'

const fixture = (scene3d: unknown = install({ THREE: T }).bind({})) => {
  const scene = new T.Scene()
  const camera = new T.PerspectiveCamera()
  const el = {}
  const opts = {
    three: T,
    scene3d,
    scene,
    camera,
    material: () => new T.MeshStandardMaterial(),
    light: () => ({ position: { set() {}, copy() {} } })
  }
  return { el, opts, scene }
}

test('the mounted product halo adopts the track pose at the same source second on forward and reverse seeks', () => {
  const { el, opts, scene } = fixture()
  productStage.mount(el, opts)
  const ring = scene.getObjectsByProperty('isMesh', true).find((object: InstanceType<typeof T.Object3D>) => {
    return object instanceof T.Mesh && object.geometry instanceof T.TorusGeometry
  }) as InstanceType<typeof T.Mesh> | undefined
  assert.ok(ring?.parent)
  assert.equal(ring.parent.matrixAutoUpdate, false)
  const sample = (seconds: number, fps: number) => {
    productStage.drawAt({ el, clock: { localFrame: seconds * fps, fps } })
    const pivot = ring.getWorldPosition(new T.Vector3())
    const orientation = new T.Vector3(0, 0, -1).transformDirection(ring.matrixWorld)
    assert.ok(orientation.distanceTo(new T.Vector3(0, 1, 0)) < 1e-12)
    assert.ok(Math.abs(pivot.x) < 1e-12 && Math.abs(pivot.z) < 1e-12)
    return { y: pivot.y, scale: ring.scale.z }
  }
  const expected = [
    [0, -0.72, 1],
    [0.5, -0.56, 1.08],
    [1.5, -0.88, 0.92],
    [2.5, -0.56, 1.08],
    [0.5, -0.56, 1.08],
    [0, -0.72, 1]
  ]
  for (const fps of [24, 30, 60, 120]) {
    for (const [seconds, y, scale] of expected as [number, number, number][]) {
      const read = sample(seconds, fps)
      assert.ok(Math.abs(read.y - y) < 1e-12, JSON.stringify({ fps, seconds, read }))
      assert.ok(Math.abs(read.scale - scale) < 1e-12)
    }
  }
})

test('product stage rejects a missing geometry binding before adding scene resources', () => {
  const { el, opts, scene } = fixture({})
  assert.throws(() => productStage.mount(el, opts), /requires geom.slideAssembly/)
  assert.equal(scene.children.length, 0)
})
