import assert from 'node:assert/strict'
import test from 'node:test'
import * as THREE from 'three'
import { adoptedView, renderWithAdoptedView } from '../../../packages/engine/compiler/src/adapters/adopted-view.ts'

test('independent draft and final views allow a repeated seek but refuse late pose and projection writes', () => {
  const draft = new THREE.PerspectiveCamera()
  const final = draft.clone()
  const seal = adoptedView(final, 'scene/chip')
  const seek = () => {
    final.copy(draft, false)
    final.position.set(5, 0, 10)
    final.lookAt(0, 0, 0)
    final.updateMatrixWorld(true)
    seal.publish()
  }
  seek()
  draft.position.set(900, 900, 900)
  const reference = seal.read().matrixWorld.toArray()
  assert.equal(seal.read().position.x, 5)
  final.position.x = 6
  assert.throws(() => seal.read(), /E_DOMAIN_CAMERA_LATE_WRITE:.*scene\/chip/)
  seek()
  assert.deepEqual(seal.read().matrixWorld.toArray(), reference)
  final.projectionMatrix.elements[0] += 1
  assert.throws(() => seal.read(), /E_DOMAIN_CAMERA_LATE_WRITE/)
  seek()
  assert.deepEqual(seal.read().matrixWorld.toArray(), reference)
})

test('adopted layer and sub-view changes reject even without rebuilding matrices', () => {
  const camera = new THREE.PerspectiveCamera()
  const seal = adoptedView(camera, 'scene/clip')
  seal.publish()
  camera.layers.set(5)
  assert.throws(seal.read, /E_DOMAIN_CAMERA_LATE_WRITE/)
  seal.publish()
  camera.setViewOffset(100, 80, 2, 5, 90, 70)
  seal.publish()
  camera.view!.offsetX = 12
  assert.throws(seal.read, /E_DOMAIN_CAMERA_LATE_WRITE/)
  seal.publish()
  camera.view = null
  assert.throws(seal.read, /E_DOMAIN_CAMERA_LATE_WRITE/)
})

test('render hooks may prepare materials but cannot change the view before Three culls', () => {
  const scene = new THREE.Scene()
  const camera = new THREE.PerspectiveCamera()
  const mirror = camera.clone()
  const seal = adoptedView(camera, 'scene/clip')
  seal.publish()
  const draw = (view: typeof camera, run: () => void) =>
    renderWithAdoptedView(THREE, scene, view, 'scene/clip', seal.read, run)
  let culled = false
  const before = (_renderer: unknown, _scene: unknown, view: typeof camera) => view.layers.set(5)
  scene.onBeforeRender = before
  const run = (view: typeof camera) => {
    scene.onBeforeRender(null!, scene, view, null!, null!, null!)
    culled = true
    scene.onAfterRender(null!, scene, view, null!, null!, null!)
  }
  scene.onAfterRender = (_renderer: unknown, _scene: unknown, view: typeof camera) => view.layers.set(0)
  assert.throws(() => draw(camera, () => run(camera)), /E_DOMAIN_CAMERA_LATE_WRITE/)
  assert.equal(culled, false)
  assert.equal(scene.onBeforeRender, before)
  camera.layers.set(0)
  assert.throws(() => draw(mirror, () => run(mirror)), /E_DOMAIN_CAMERA_LATE_WRITE/)
  assert.equal(camera.layers.mask, 1)
  assert.equal(culled, false)

  const material = new THREE.MeshBasicMaterial()
  const mesh = new THREE.Mesh(new THREE.BoxGeometry(), material)
  scene.add(mesh)
  delete (scene as any).onBeforeRender
  delete (scene as any).onAfterRender
  const prepare = () => material.color.set('red')
  material.onBeforeRender = prepare
  draw(camera, () => Reflect.apply(material.onBeforeRender, material, [null, scene, camera, mesh.geometry, mesh, null]))
  assert.equal(material.onBeforeRender, prepare)
  assert.equal(material.color.getHex(), 0xff0000)
})

test('a one-shot Three render hook stays removed after the pass', () => {
  const scene = new THREE.Scene()
  const camera = new THREE.PerspectiveCamera()
  const mesh = new THREE.Mesh()
  scene.add(mesh)
  let count = 0
  mesh.onBeforeRender = function (this: typeof mesh) {
    count++
    this.onBeforeRender = THREE.Object3D.prototype.onBeforeRender
  }
  const render = () =>
    renderWithAdoptedView(
      THREE,
      scene,
      camera,
      'scene/one-shot',
      () => {},
      () => {
        mesh.onBeforeRender(null!, scene, camera, mesh.geometry, mesh.material, null!)
      }
    )
  render()
  render()
  assert.equal(count, 1)
})

test('a failed or pending publication never borrows the prior view at the same sample', () => {
  const camera = new THREE.PerspectiveCamera()
  const view = adoptedView(camera, 'scene/replay')
  // During initial mount a consumer can obtain the initial Transforms object.
  assert.equal(view.read(), camera)
  view.publish()
  view.invalidate()
  assert.throws(view.read, /E_DOMAIN_CAMERA_COMMIT.*scene\/replay/)
  camera.far = Infinity
  assert.throws(view.publish, /invalid view/)
  assert.throws(view.read, /no adopted view for this sample/)
  camera.far = 2000
  view.publish()
  assert.equal(view.read(), camera)
})
