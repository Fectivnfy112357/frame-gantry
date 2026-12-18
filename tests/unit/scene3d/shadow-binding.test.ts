import assert from 'node:assert/strict'
import test from 'node:test'
import * as THREE from 'three'
import { bindDirectionalShadows } from '../../../packages/engine/scene3d/src/lighting/shadow-binding.ts'

function mount() {
  const scene = new THREE.Scene()
  const light = new THREE.DirectionalLight()
  light.position.set(2, 6, 3)
  light.castShadow = true
  const world = new THREE.Group()
  const shadowed = new THREE.MeshStandardMaterial()
  const caster = new THREE.Mesh(new THREE.BoxGeometry(2, 6, 4), shadowed)
  caster.castShadow = true
  const receiver = new THREE.Mesh(new THREE.BoxGeometry(40, 0.1, 24), shadowed)
  receiver.position.set(4, -3, -3)
  receiver.receiveShadow = true
  const camera = new THREE.PerspectiveCamera()
  world.add(caster, receiver, light, light.target)
  scene.add(world)
  return { scene, light, world, caster, receiver, camera, shadows: bindDirectionalShadows(THREE, scene) }
}

function proveBox(object: ReturnType<typeof mount>['caster'], light: ReturnType<typeof mount>['light']) {
  const { min, max } = new THREE.Box3().setFromObject(object)
  for (const x of [min.x, max.x])
    for (const y of [min.y, max.y])
      for (const z of [min.z, max.z]) {
        const p = new THREE.Vector3(x, y, z).project(light.shadow.camera)
        // The bounds passed into the fitter enclose every used world corner,
        // with actual configured filter margin and nonzero depth padding.
        assert.ok(Math.abs(p.x) <= 1 && Math.abs(p.y) <= 1 && Math.abs(p.z) < 1, p.toArray().join(','))
      }
}

test('the renderer binding uses the adopted pose under a rotated parent and reuses static geometry ranges', () => {
  const { light, world, caster, receiver, camera, shadows } = mount()
  world.position.set(10, 4, -7)
  world.rotation.y = Math.PI / 6
  caster.position.set(2, 1, 3)
  let measurements = 0
  const measure = caster.geometry.computeBoundingBox.bind(caster.geometry)
  caster.geometry.computeBoundingBox = () => {
    measurements++
    measure()
  }
  let target: InstanceType<typeof THREE.Vector3> | null = null
  const inputDirection = new THREE.Vector3(2, 6, 3).applyQuaternion(world.quaternion).normalize()
  for (const x of [2, 75, -50]) {
    caster.position.x = x
    shadows.update(camera, true)
    assert.equal(light.castShadow, true)
    assert.equal(light.shadow.map, null, 'only Three itself may allocate a shadow map')
    assert.ok(
      light
        .getWorldPosition(new THREE.Vector3())
        .sub(light.target.getWorldPosition(new THREE.Vector3()))
        .normalize()
        .distanceTo(inputDirection) < 1e-12
    )
    light.shadow.updateMatrices(light)
    proveBox(caster, light)
    proveBox(receiver, light)
    if (target) assert.ok(target.distanceTo(light.shadow.camera.position) > 0)
    target = light.shadow.camera.position.clone()
  }
  assert.equal(measurements, 1)
  const attribute = caster.geometry.attributes.position!
  attribute.setX(0, 315)
  attribute.needsUpdate = true
  shadows.update(camera, true)
  assert.equal(measurements, 2)
  assert.equal(light.shadow.map, null)
  shadows.dispose()
  assert.deepEqual(light.position.toArray(), [2, 6, 3])
})

test('missing readers, missing casters and disabled shadow channel do not leave a drawable shadow map', () => {
  const { light, caster, receiver, world, camera, shadows } = mount()
  receiver.material = new THREE.MeshBasicMaterial()
  shadows.update(camera, true)
  assert.equal(light.castShadow, false, 'unlit geometry does not read a shadow')
  const fixture = new THREE.Mesh(new THREE.PlaneGeometry(12, 12), new THREE.MeshStandardMaterial())
  fixture.receiveShadow = true
  fixture.rotation.x = -Math.PI / 2
  world.add(fixture)
  shadows.update(camera, true)
  assert.equal(light.castShadow, true)
  assert.equal(light.shadow.map, null)
  let disposed = 0
  const target = new THREE.WebGLRenderTarget(128, 128)
  const pass = new THREE.WebGLRenderTarget(128, 128)
  for (const item of [target, pass]) item.addEventListener('dispose', () => disposed++)
  light.shadow.map = target
  light.shadow.mapPass = pass
  fixture.removeFromParent()
  shadows.update(camera, true)
  assert.equal(light.castShadow, false)
  assert.equal(light.shadow.map, null)
  assert.equal(light.shadow.mapPass, null)
  assert.equal(disposed, 2)
  world.add(fixture)
  caster.visible = false
  shadows.update(camera, true)
  assert.equal(light.castShadow, false)
  caster.visible = true
  camera.layers.disable(0)
  shadows.update(camera, true)
  assert.equal(light.castShadow, false)
  camera.layers.enable(0)
  shadows.update(camera, false)
  assert.equal(light.castShadow, false)
  shadows.update(camera, true)
  assert.equal(light.castShadow, true)
  shadows.dispose()
  shadows.dispose()
  assert.equal(disposed, 2)
  assert.throws(() => shadows.update(camera, true), /binding is disposed/)
})

test('an unknown custom depth deformation is refused before lights adopt a new fit', () => {
  const { light, caster, camera, shadows } = mount()
  caster.customDepthMaterial = new THREE.MeshDepthMaterial()
  const before = light.position.clone()
  assert.throws(() => shadows.update(camera, true), /no CPU range proof/)
  assert.ok(light.position.equals(before))
  shadows.dispose()
})

test('a moved skeleton is measured from adopted bone matrices rather than its bind-pose geometry box', () => {
  const { light, caster, world, camera, shadows } = mount()
  caster.removeFromParent()
  const geometry = new THREE.BoxGeometry(2, 3, 4)
  const count = geometry.attributes.position.count
  geometry.setAttribute('skinIndex', new THREE.Uint16BufferAttribute(new Uint16Array(count * 4), 4))
  const weights = new Float32Array(count * 4)
  for (let i = 0; i < count; i++) weights[4 * i] = 1
  geometry.setAttribute('skinWeight', new THREE.Float32BufferAttribute(weights, 4))
  const joint = new THREE.Bone()
  const arm = new THREE.SkinnedMesh(geometry, new THREE.MeshStandardMaterial())
  arm.castShadow = true
  arm.add(joint)
  arm.bind(new THREE.Skeleton([joint]))
  world.add(arm)
  shadows.update(camera, true)
  light.shadow.updateMatrices(light)
  const before = light.shadow.camera.position.clone()
  joint.position.set(81, 9, -3)
  shadows.update(camera, true)
  light.shadow.updateMatrices(light)
  assert.ok(light.shadow.camera.position.distanceTo(before) > 20)
  for (let i = 0; i < count; i++) {
    const p = arm.getVertexPosition(i, new THREE.Vector3()).applyMatrix4(arm.matrixWorld).project(light.shadow.camera)
    assert.ok(Math.abs(p.x) < 1 && Math.abs(p.y) < 1 && Math.abs(p.z) < 1)
  }
  shadows.dispose()
})

test('a shadow fit never changes the authored direction, including a target-only edit on disable', () => {
  const { light, caster, receiver, camera, shadows } = mount()
  const original = light.shadow.updateMatrices
  caster.position.set(45, 8, -12)
  shadows.update(camera, true)
  light.shadow.updateMatrices(light)
  proveBox(caster, light)
  assert.notDeepEqual(light.shadow.camera.position.toArray(), light.position.toArray())
  assert.deepEqual(light.position.toArray(), [2, 6, 3])
  assert.deepEqual(light.target.position.toArray(), [0, 0, 0])
  light.target.position.set(0, 2, 0)
  shadows.update(camera, false)
  assert.equal(light.shadow.updateMatrices, original)
  assert.deepEqual(light.position.clone().sub(light.target.position).toArray(), [2, 4, 3])
  shadows.update(camera, true)
  light.shadow.updateMatrices(light)
  assert.ok(
    light.shadow.camera.getWorldDirection(new THREE.Vector3()).distanceTo(new THREE.Vector3(-2, -4, -3).normalize()) <
      1e-12
  )
  receiver.visible = false
  shadows.update(camera, true)
  assert.equal(light.shadow.updateMatrices, original)
  assert.deepEqual(light.target.position.toArray(), [0, 2, 0])
  shadows.dispose()
  assert.deepEqual(light.position.toArray(), [2, 6, 3])
})

test('two directional shadows sharing one authored target keep independent directions across repeated samples', () => {
  const { light, caster, world, camera, shadows } = mount()
  const second = new THREE.DirectionalLight()
  second.position.set(-7, 3, 1)
  second.target = light.target
  second.castShadow = true
  world.add(second)
  caster.position.x = 62
  for (let tick = 0; tick < 3; tick++) {
    shadows.update(camera, true)
    for (const [lamp, direction] of [
      [light, [2, 6, 3]],
      [second, [-7, 3, 1]]
    ] as const) {
      lamp.shadow.updateMatrices(lamp)
      assert.deepEqual(lamp.position.toArray(), [...direction])
      assert.deepEqual(lamp.target.position.toArray(), [0, 0, 0])
      const toward = lamp.shadow.camera.getWorldDirection(new THREE.Vector3()).negate()
      assert.ok(toward.distanceTo(new THREE.Vector3(...direction).normalize()) < 1e-12)
      proveBox(caster, lamp)
    }
  }
  shadows.dispose()
})
