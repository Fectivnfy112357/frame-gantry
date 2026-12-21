import assert from 'node:assert/strict'
import test from 'node:test'
import * as THREE from 'three'
import { bindStudioLighting } from '../../../../packages/engine/compiler/src/adapters/studio-lighting.ts'

const config = {
  instancePath: 'studio-unit',
  light: {
    key: { color: '#ffffff', intensity: 2 },
    fill: { color: '#cccccc', intensity: 1 },
    ambient: { color: '#ffffff', intensity: 0 }
  },
  shadows: { enabled: true, mapSize: 512, softness: 0 }
}

function setup() {
  const scene = new THREE.Scene()
  const camera = new THREE.PerspectiveCamera(50, 1, 0.1, 100)
  camera.position.set(0, 0, 6)
  camera.updateMatrixWorld()
  const subject = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), new THREE.MeshStandardMaterial())
  subject.position.set(2, 0, 0)
  scene.add(subject)
  const owned: any[] = []
  const rig = bindStudioLighting(THREE, scene, config, (light) => owned.push(light))
  rig.prepare({ subject, keyDirection: [1, 0, 1], sourceRange: [2, 4], fillRatio: 0.4 })
  return { scene, camera, subject, owned, rig }
}

test('world light and target are correctly installed in a translated, rotated and scaled native scene', () => {
  const { scene, camera, subject, owned, rig } = setup()
  scene.position.set(8, 0, 0)
  scene.rotation.y = Math.PI / 2
  scene.scale.set(1.25, 2, 1)
  rig.update(camera)
  scene.updateMatrixWorld()
  assert.equal(owned.length, 2)
  const key = owned[0]
  const center = subject.getWorldPosition(new THREE.Vector3())
  assert.ok(center.distanceTo(new THREE.Vector3(8, 0, -2.5)) < 1e-12)
  const lightTarget = key.target.getWorldPosition(new THREE.Vector3())
  assert.ok(lightTarget.distanceTo(center) < 1e-12)
  const ray = key.getWorldPosition(new THREE.Vector3()).sub(lightTarget)
  assert.ok(Math.abs(ray.length() - 3) < 1e-12)
  assert.ok(ray.normalize().distanceTo(new THREE.Vector3(1, 0, 1).normalize()) < 1e-12)
  assert.notDeepEqual(key.target.position.toArray(), lightTarget.toArray(), 'local positions are not world coordinates')
  rig.release()
  assert.equal(key.parent, null)
  assert.equal(key.target.parent, null)
})

test('a singular scene is refused before allocating a partial light rig', () => {
  const { scene, camera, owned, rig } = setup()
  scene.scale.x = 0
  assert.throws(() => rig.update(camera), /E_DOMAIN_STUDIO_TRANSFORM/)
  assert.equal(owned.length, 0)
  scene.scale.x = 1
  rig.update(camera)
  assert.equal(owned.length, 2)
})

test('lights follow public adopted camera layers without acquiring a private shadow channel', () => {
  const { camera, subject, owned, rig } = setup()
  camera.layers.set(2)
  camera.layers.enable(31)
  subject.layers.set(2)
  rig.update(camera)
  for (const light of owned) {
    assert.equal(light.layers.mask, 1 << 2)
    assert.equal(light.shadow.camera.layers.mask, 1)
  }
  camera.layers.set(3)
  subject.layers.set(3)
  rig.update(camera)
  assert.equal(owned.length, 2, 'a new view mask does not recreate the lights')
  for (const light of owned) assert.equal(light.layers.mask, 1 << 3)
  camera.layers.set(31)
  subject.layers.set(31)
  assert.throws(() => rig.update(camera), /E_DOMAIN_STUDIO_SUBJECT/)
})

test('a normally translated affine root retains the world light ray without origin-scaled tolerances', () => {
  const { scene, camera, subject, owned, rig } = setup()
  scene.position.set(1e6, -150, 1e5)
  scene.rotation.set(0.2, 0.67, -0.1)
  scene.scale.set(1.2, 0.8, 1.4)
  rig.update(camera)
  scene.updateMatrixWorld()
  const key = owned[0]
  const center = subject.getWorldPosition(new THREE.Vector3())
  const target = key.target.getWorldPosition(new THREE.Vector3())
  const ray = key.getWorldPosition(new THREE.Vector3()).sub(target)
  assert.ok(target.distanceTo(center) < 1e-8)
  assert.ok(Math.abs(ray.length() - 3) < 1e-8)
  assert.ok(ray.normalize().distanceTo(new THREE.Vector3(1, 0, 1).normalize()) < 1e-8)
})
