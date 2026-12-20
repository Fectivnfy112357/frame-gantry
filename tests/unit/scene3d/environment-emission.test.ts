import assert from 'node:assert/strict'
import test from 'node:test'
import * as THREE from 'three'
import { createFlowEmitter } from '../../../packages/engine/scene3d/src/environment/flow.ts'
import { createWindField } from '../../../packages/engine/scene3d/src/environment/wind.ts'
import { prepareSpray } from '../../../packages/engine/scene3d/src/environment/spray.ts'
import { createPrecipitationEmitter } from '../../../packages/engine/scene3d/src/environment/precipitation.ts'
import { bindSurfaceQueries } from '../../../packages/engine/scene3d/src/geometry/surface-selection.ts'
import { waterTrack } from '../../../packages/engine/scene3d/src/motion/water-contact-track.ts'

test('wind reversal reverses local bending while leaving a named geometry anchor unchanged', () => {
  const anchored = new THREE.Group()
  anchored.position.set(5, 1, 2)
  const crown = new THREE.Group()
  crown.position.y = 2
  anchored.add(crown)
  const parameters = {
    id: 'grove',
    seed: 72,
    min: [0, 0, 0] as const,
    max: [10, 10, 10] as const,
    wavelength: 9,
    periodSeconds: 3,
    bendPerSpeed: 0.1
  }
  const east = createWindField({ ...parameters, velocity: [4, 0, 0] })
  const west = createWindField({ ...parameters, velocity: [-4, 0, 0] })
  const initial = anchored.getWorldPosition(new THREE.Vector3()).toArray()
  const sample = crown.getWorldPosition(new THREE.Vector3()).toArray()
  const a = east.bendAt(sample, 0.75)
  const b = west.bendAt(sample, 0.75)
  assert.ok(a.angle > 0)
  assert.equal(a.angle, b.angle)
  assert.equal(a.phase, b.phase)
  crown.rotation.z = a.direction[0] * a.angle
  const topA = crown.localToWorld(new THREE.Vector3(0, 2, 0)).toArray()
  crown.rotation.z = b.direction[0] * b.angle
  const topB = crown.localToWorld(new THREE.Vector3(0, 2, 0)).toArray()
  assert.ok(topA[0] < initial[0] && topB[0] > initial[0])
  assert.deepEqual(anchored.getWorldPosition(new THREE.Vector3()).toArray(), initial)
  assert.deepEqual(west.sampleAt([10, 3, 2], 0.75), [0, 0, 0])
  assert.notEqual(east.strengthAt([1, 3, 2], 0.75), east.strengthAt(sample, 0.75))
})

test('fixed-point wind exposure integrates the actual speed instead of multiplying by a terminal sample', () => {
  const wind = createWindField({
    id: 'timed-field',
    seed: 9,
    min: [-1, -1, -1],
    max: [1, 1, 1],
    velocity: [8, 0, 0],
    wavelength: 3,
    periodSeconds: 2,
    bendPerSpeed: 0
  })
  const pos = [0, 0, 0] as const
  assert.deepEqual(wind.exposureAt(pos, 0, 0), [0, 0, 0])
  assert.ok(Math.abs(wind.exposureAt(pos, 0, 2)[0] - 8) < 1e-12)
  assert.ok(
    Math.abs(wind.exposureAt(pos, 0, 0.75)[0] + wind.exposureAt(pos, 0.75, 2)[0] - wind.exposureAt(pos, 0, 2)[0]) <
      1e-12
  )
  assert.deepEqual(wind.exposureAt([1, 1, 1], 0, 2), [0, 0, 0])
  assert.throws(() => wind.exposureAt(pos, 2, 1), /invalid exposure window/)
})

test('short wind exposure keeps the instantaneous limit even in a very slow authored gust', () => {
  const parameters = {
    id: 'long-gust',
    seed: 9,
    min: [-1, -1, -1] as const,
    max: [1, 1, 1] as const,
    wavelength: 3,
    periodSeconds: 1e20,
    bendPerSpeed: 0
  }
  const wind = createWindField({ ...parameters, velocity: [8, 0, 0] })
  const reversed = createWindField({ ...parameters, velocity: [-8, 0, 0] })
  const anchor = [0, 0, 0] as const
  const [sample] = wind.sampleAt(anchor, 0)
  assert.ok(Math.abs(sample - 4) > 0.1, 'fixture must distinguish a local gust from its period average')
  const [distance] = wind.exposureAt(anchor, 0, 0.25)
  assert.ok(Math.abs(distance - sample * 0.25) < 1e-12)
  assert.equal(reversed.exposureAt(anchor, 0, 0.25)[0], -distance)
  const speed = Number.MAX_VALUE
  const steadyAverage = createWindField({ ...parameters, periodSeconds: 2, velocity: [speed, 0, 0] })
  assert.ok(Math.abs(steadyAverage.exposureAt(anchor, 0, 2)[0] / speed - 1) < 1e-12)
})

test('an isolated nozzle changes flow direction, with half-open emission and no particles after expiry', () => {
  const input = {
    id: 'nozzle',
    seed: 12,
    mouth: [0, 2, 0] as const,
    initialSpeed: [4, 4] as const,
    acceleration: [0, -8, 0] as const,
    startSeconds: 1,
    stopSeconds: 2,
    ratePerSecond: 4,
    lifeSeconds: 0.5
  }
  const x = createFlowEmitter({ ...input, direction: [2, 0, 0] })
  const z = createFlowEmitter({ ...input, direction: [0, 0, -1] })
  assert.deepEqual(x.sampleAt(0), [])
  assert.deepEqual(
    x.sampleAt(1).map((s) => s.index),
    [0]
  )
  assert.deepEqual(
    x.sampleAt(1.5).map((s) => s.index),
    [1, 2]
  )
  assert.deepEqual(x.sampleAt(2), [{ index: 3, age: 0.25, position: [1, 1.75, 0], velocity: [4, -2, 0] }])
  assert.deepEqual(z.sampleAt(2), [{ index: 3, age: 0.25, position: [0, 1.75, -1], velocity: [0, -2, -4] }])
  assert.deepEqual(x.sampleAt(2.25), [])
  assert.deepEqual(
    x.sampleAt(1.5).map((s) => s.index),
    [1, 2]
  )
  assert.throws(() => createFlowEmitter({ ...input, direction: [0, 1, 0], ratePerSecond: 10_000 }), /PARTICLE_BUDGET/)
  assert.throws(
    () => createFlowEmitter({ ...input, direction: [0, 1, 0], startSeconds: 1e16, stopSeconds: 1e16 + 4 }),
    /numeric precision|source-time precision/
  )
})

test('a true stone contact prepares spray matrices without a cast or renderer, and seeks cold', () => {
  const rock = waterTrack(
    'rock',
    'tip',
    'pond',
    [
      { frame: 0, position: [1, 2, 0] },
      { frame: 24, position: [1, -2, 0] }
    ],
    0,
    24
  )
  const source = { contacts: rock.entries, source: rock.contactSource('shot') }
  const spray = prepareSpray(THREE, [source, source], 6, 0.03)
  assert.equal(spray.capacity, 6)
  const sample = (time: number) => {
    const matrices: number[][] = []
    const count = spray.sampleAt(time, (index, m: { toArray(): number[] }) => {
      matrices[index] = m.toArray()
    })
    assert.equal(matrices.length, count)
    return matrices
  }
  assert.deepEqual(sample(0.25), [])
  const captured = sample(0.51)
  assert.equal(captured.length, 6)
  assert.ok(captured.every((m) => m[13]! > 0))
  assert.deepEqual(sample(10), [])
  assert.deepEqual(sample(0.51), captured)
})

test('rain reads real bound shelter and dry-ground triangles without emitting surface contacts', () => {
  function scene(withShelter: boolean, withWind: boolean) {
    const plane = (y: number, size: number, front = true) => {
      const mesh = new THREE.Mesh(
        new THREE.PlaneGeometry(size, size).rotateX(front ? -Math.PI / 2 : Math.PI / 2),
        new THREE.MeshBasicMaterial()
      )
      mesh.position.y = y
      mesh.updateWorldMatrix(true, false)
      return mesh
    }
    const queries = bindSurfaceQueries(THREE, [
      { surfaceId: 'dry-yard', mesh: plane(0, 24) },
      { surfaceId: 'back-facing-trim', mesh: plane(2, 12, false) },
      { surfaceId: 'unrelated-yard', mesh: plane(3.5, 12) },
      ...(withShelter ? [{ surfaceId: 'canopy', mesh: plane(3, 2) }] : [])
    ])
    return createPrecipitationEmitter({
      id: 'rain-band',
      seed: 23,
      origin: [0, 4, 0],
      size: [0.3, 0.3],
      yaw: Math.PI / 3,
      fallSpeed: 2,
      startSeconds: 0,
      stopSeconds: 0.25,
      ratePerSecond: 4,
      lifeSeconds: 3,
      shelters: withShelter ? ['canopy'] : [],
      receivers: ['dry-yard', 'back-facing-trim'],
      wind: withWind
        ? createWindField({
            id: 'crosswind',
            seed: 9,
            min: [-2, 1, -2],
            max: [2, 6, 2],
            velocity: [2, 0, 0],
            wavelength: 10,
            periodSeconds: 2,
            bendPerSpeed: 0.01
          })
        : undefined,
      ray: queries.ray
    })
  }
  const covered = scene(true, false)
  const open = scene(false, false)
  const windy = scene(false, true)
  const roof = covered.sampleAt(0.25)[0]!.landing!
  const yard = open.sampleAt(0.25)[0]!.landing!
  assert.equal(roof.kind, 'shelter')
  assert.equal(roof.surfaceId, 'canopy')
  assert.equal(roof.age, 0.5)
  assert.equal(yard.kind, 'receiver')
  assert.equal(yard.surfaceId, 'dry-yard')
  assert.equal(yard.age, 2)
  assert.deepEqual(covered.sampleAt(0.5), [])
  assert.equal(open.sampleAt(0.5)[0]!.point[1], 3)
  assert.deepEqual(open.sampleAt(2), [])
  assert.equal(open.sampleAt(0.25)[0]!.landing!.surfaceId, 'dry-yard')
  const blown = windy.sampleAt(0.25)[0]!
  assert.ok(blown.point[0] > open.sampleAt(0.25)[0]!.point[0])
  assert.ok(blown.landing!.point[0] > yard.point[0])
  assert.equal(blown.landing!.surfaceId, 'dry-yard')
})

test('represented lifetime boundary keeps both drops inside the emitter buffer bound on cold and reverse seek', () => {
  let rays = 0
  const emitter = createPrecipitationEmitter({
    id: 'uncovered-yard-edge',
    seed: 2,
    origin: [0, 1, 0],
    size: [2, 2],
    yaw: 0,
    fallSpeed: 9,
    startSeconds: 0,
    stopSeconds: 2,
    ratePerSecond: 3,
    lifeSeconds: 1 / 3,
    shelters: [],
    receivers: ['yard'],
    reuseStationaryLaunches: true,
    ray: () => {
      rays++
      return []
    }
  })
  const boundary = 4 / 3
  const cold = emitter.sampleAt(boundary)
  assert.deepEqual(
    cold.map(({ index }) => index),
    [3, 4]
  )
  assert.ok(cold.length <= emitter.capacity)
  assert.equal(rays, 2)
  emitter.sampleAt(1.5)
  assert.equal(rays, 2, 'overlapping live drops reuse their adopted collision')
  assert.deepEqual(emitter.sampleAt(boundary), cold)
  assert.deepEqual(emitter.sampleAt(3), [])
  assert.deepEqual(emitter.sampleAt(boundary), cold)
  assert.equal(rays, 5, 'a cleared window does not retain launch history')
  assert.ok(emitter.capacity <= 6, 'never reserve more than the total births')
})
