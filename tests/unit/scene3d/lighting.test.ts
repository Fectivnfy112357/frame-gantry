import assert from 'node:assert/strict'
import test from 'node:test'
import * as THREE from 'three'
import { daylightIncidence, planDaylightOpening } from '../../../packages/engine/scene3d/src/lighting/daylight.ts'
import { fitDirectionalShadow, type LightBounds } from '../../../packages/engine/scene3d/src/lighting/exposure.ts'
import type { Vec3 } from '@framegantry/schema'

const receiver: LightBounds = { min: [10, -2, 6], max: [21, -2, 13] }
const small: LightBounds = { min: [12, 1, 7], max: [14, 4, 10] }
const moved: LightBounds = { min: [43, 1, 27], max: [45, 4, 30] }
const fit = (direction: Vec3, caster: LightBounds) =>
  fitDirectionalShadow(THREE, {
    direction,
    casters: [caster],
    receivers: [receiver],
    mapSize: [512, 256],
    filterRadiusPx: 2
  })

test('the actual directional shadow camera contains off-centre movable casters in both light directions', () => {
  for (const direction of [
    [2, 3, -4],
    [-2, -3, 4],
    [0, 1, 0]
  ] as Vec3[]) {
    const before = fit(direction, small)
    const now = fit(direction, moved)
    assert.notDeepEqual(before.target, now.target)
    assert.deepEqual(now.mapSize, [512, 256])
    const key = new THREE.DirectionalLight()
    key.position.set(...now.position)
    key.target.position.set(...now.target)
    const { position: _position, target: _target, up, mapSize, ...planes } = now
    Object.assign(key.shadow.camera, planes)
    key.shadow.camera.up.set(...up)
    key.shadow.camera.updateProjectionMatrix()
    key.updateMatrixWorld()
    key.target.updateMatrixWorld()
    key.shadow.updateMatrices(key)
    const fromTarget = key.position.clone().sub(key.target.position).normalize()
    assert.ok(fromTarget.distanceTo(new THREE.Vector3(...direction).normalize()) < 1e-12)
    for (const box of [moved, receiver])
      for (const x of [box.min[0], box.max[0]])
        for (const y of [box.min[1], box.max[1]])
          for (const z of [box.min[2], box.max[2]]) {
            const point = new THREE.Vector3(x, y, z).project(key.shadow.camera)
            assert.ok(Math.abs(point.x) <= 1 - 4 / mapSize[0] + 1e-12)
            assert.ok(Math.abs(point.y) <= 1 - 4 / mapSize[1] + 1e-12)
            assert.ok(Math.abs(point.z) < 1)
          }
    assert.equal(key.shadow.camera.isOrthographicCamera, true)
  }
})

test('the shadow solver rejects unusable geometry or budget rather than using a preset span', () => {
  assert.throws(() => fit([0, 0, 0], small), /E_DOMAIN_LIGHT_DIRECTION/)
  assert.throws(() => fit([1, 0, 0], { min: [2, 1, 3], max: [1, 4, 5] }), /E_DOMAIN_LIGHT_BOUNDS/)
  assert.throws(
    () =>
      fitDirectionalShadow(THREE, {
        direction: [0, 1, 0],
        casters: [small],
        receivers: [],
        mapSize: [32, 32],
        filterRadiusPx: 1
      }),
    /needs a caster and a receiver/
  )
  assert.throws(
    () =>
      fitDirectionalShadow(THREE, {
        direction: [0, 1, 0],
        casters: [small],
        receivers: [receiver],
        mapSize: [4, 4],
        filterRadiusPx: 2
      }),
    /E_DOMAIN_LIGHT_SHADOW_MAP/
  )
})

test('the supplied solar direction actually projects the opening, and reversing it empties the front-facing coverage', () => {
  const throughWindow = (towardsSun: Vec3) =>
    daylightIncidence(THREE, {
      towardsSun,
      opening: { min: [10, 2, 3], max: [12, 4, 3] },
      receiver: { point: [0, 0, 0], normal: [0, 1, 0] }
    })
  const lit = throughWindow([1, 1, 0])
  assert.deepEqual(
    lit.footprint.sort((a, b) => a[0] - b[0]),
    [
      [6, 0, 3],
      [8, 0, 3],
      [10, 0, 3]
    ]
  )
  assert.deepEqual(throughWindow([-1, -1, 0]).footprint, [])
  assert.throws(() => throughWindow([0, 0, 0]), /E_DOMAIN_LIGHT_DIRECTION/)
})

test('投影裁剪保持光斑起点与绕向，只有共边时没有可照亮的面积', () => {
  const spec = {
    opening: { min: [-1, 2, -1], max: [1, 2, 1] },
    receiver: { min: [-2, 0, -2], max: [2, 0, 2], normal: [0, 1, 0] }
  } satisfies Parameters<typeof planDaylightOpening>[2]
  assert.deepEqual(planDaylightOpening(THREE, [2, 2, 0], spec).lit, [
    [-2, -1],
    [-1, -1],
    [-1, 1],
    [-2, 1]
  ])
  assert.throws(() => planDaylightOpening(THREE, [3, 2, 0], spec), /E_DOMAIN_DAYLIGHT_COVERAGE/)
})

test('bounded daylight refuses grazing, a missed receiver and a window downstream of the receiver', () => {
  const spec = {
    opening: { min: [-0.35, 2, -0.5], max: [0.35, 2, 0.5] },
    receiver: { min: [-2.6, 0, -1.65], max: [2.6, 0, 1.65], normal: [0, 1, 0] }
  } satisfies Parameters<typeof planDaylightOpening>[2]
  const east = planDaylightOpening(THREE, [-1, 2, 0], spec)
  const west = planDaylightOpening(THREE, [1, 2, 0], spec)
  assert.equal(east.vertices.length, 72)
  assert.equal(west.vertices.length, 72)
  assert.ok(east.vertices.every((value, axis) => axis % 3 !== 1 || value === 2))
  assert.equal(east.direction[0], -west.direction[0])
  const receiver = { ...spec.receiver, min: [1.6, 0, -1.65] as Vec3 }
  assert.throws(() => planDaylightOpening(THREE, [-1, 2, 0], { ...spec, receiver }), /E_DOMAIN_DAYLIGHT_COVERAGE/)
  assert.throws(() => planDaylightOpening(THREE, [1, 0, 0], spec), /E_DOMAIN_DAYLIGHT_APERTURE/)
  assert.throws(() => planDaylightOpening(THREE, [1, -2, 0], spec), /E_DOMAIN_DAYLIGHT_COVERAGE/)
  assert.throws(
    () =>
      planDaylightOpening(THREE, [-1, 2, 0], { ...spec, opening: { min: [-0.35, -1, -0.5], max: [0.35, -1, 0.5] } }),
    /E_DOMAIN_DAYLIGHT_COVERAGE/
  )
})
