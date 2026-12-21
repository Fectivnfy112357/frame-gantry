import test from 'node:test'
import assert from 'node:assert/strict'
import * as THREE from 'three'
import { install } from '../../../packages/engine/scene3d/src/vendor-entry.ts'

test('实际 vendor mount 只接纳一代同名遮罩，失败不占位，释放不能撤下后继', () => {
  const scene = new THREE.Scene()
  const otherScene = new THREE.Scene()
  let failGeometry = false
  let failTextureAt = -1
  let attempts = 0
  let allocated = 0
  let released = 0
  const vendor = install({
    THREE: {
      ...THREE,
      DataTexture: class extends THREE.DataTexture {
        constructor(...args: ConstructorParameters<typeof THREE.DataTexture>) {
          if (++attempts === failTextureAt) throw new Error('texture probe failed')
          super(...args)
          allocated++
          this.addEventListener('dispose', () => released++)
        }
      },
      PlaneGeometry: class extends THREE.PlaneGeometry {
        constructor(...args: ConstructorParameters<typeof THREE.PlaneGeometry>) {
          if (failGeometry) throw new Error('geometry probe failed')
          super(...args)
        }
      }
    }
  })
  const colors = { dark: '#333333', bright: '#ffffff' }
  const mount = (instancePath: string, owner: InstanceType<typeof THREE.Scene>) =>
    vendor.bind(colors, { instancePath, readScene: () => owner })
  const raw = (instancePath: string, surfaceId: string, wet: boolean) => ({
    descriptor: {
      owner: { instancePath, objectId: 'yard', resultName: 'wet' },
      surfaceId,
      space: 'world-xz',
      rect: { origin: [0, 0, 0], size: [4, 4] },
      resolution: [4, 4],
      validWindow: { fromSeconds: 1, toSeconds: 3 }
    },
    rainRect: wet ? { min: [0, 0], max: [4, 4] } : null,
    shelterRects: [],
    subsamples: 1,
    byteLimit: 64,
    maxSampleTests: 16
  })
  const left = mount('left', scene)
  const rebound = mount('left', scene)
  const right = mount('right', otherScene)
  const coldScene = new THREE.Scene()
  const cold = mount('left', coldScene)
  const tint = { dry: 'dark', wet: 'bright' }
  const wet = raw('left', 'deck', true)
  const first = left.coverageSurface(wet, tint)
  scene.add(first.mesh)
  assert.equal(first.sample([1, 0, 1], 1), 1)
  const initialAllocations = allocated
  assert.throws(
    () => rebound.coverageSurface(raw('left', 'deck', false), tint),
    /E_MASK_DUPLICATE.*left.*yard.*deck.*wet/
  )
  assert.equal(allocated, initialAllocations, 'a refused duplicate reaches no render allocations')

  const otherSurface = left.coverageSurface(raw('left', 'upper-deck', false), tint)
  const otherInstance = right.coverageSurface(raw('right', 'deck', false), tint)
  const coldSameName = cold.coverageSurface(raw('left', 'deck', false), tint)
  scene.add(otherSurface.mesh)
  otherScene.add(otherInstance.mesh)
  coldScene.add(coldSameName.mesh)
  assert.equal(otherSurface.sample([1, 0, 1], 1), 0)
  assert.equal(otherInstance.sample([1, 0, 1], 1), 0)
  assert.equal(coldSameName.sample([1, 0, 1], 1), 0)

  const failed = raw('left', 'never-published', true)
  failGeometry = true
  assert.throws(() => left.coverageSurface(failed, tint), /geometry probe failed/)
  failGeometry = false
  assert.equal(released, 1, 'the created texture was freed before allowing the same key again')
  failTextureAt = attempts + 2
  assert.throws(
    () => rebound.coverageSurface(failed, { ...tint, roughness: { dry: 0.8, wet: 0.2 } }),
    /texture probe failed/
  )
  assert.equal(released, 2, 'a partial lit material also relinquishes its sole allocated map')
  const retry = left.coverageSurface(failed, tint)
  scene.add(retry.mesh)
  assert.equal(retry.sample([1, 0, 1], 1), 1)

  first.mesh.removeFromParent()
  first.mesh.material.uniforms.coverage.value.addEventListener('dispose', () => {
    throw new Error('driver disposal probe failed')
  })
  assert.throws(() => first.mesh.material.dispose(), /driver disposal probe failed/)
  const replacement = rebound.coverageSurface(raw('left', 'deck', false), tint)
  scene.add(replacement.mesh)
  first.mesh.material.dispose()
  assert.equal(replacement.sample([1, 0, 1], 1), 0)
  assert.throws(() => first.sample([1, 0, 1], 1), /E_COVERAGE_SCOPE.*released/)
  assert.throws(() => left.coverageSurface(wet, tint), /E_MASK_DUPLICATE/)
  for (const surface of [first, replacement, retry, otherSurface, otherInstance, coldSameName]) {
    surface.mesh.geometry.dispose()
    surface.mesh.material.dispose()
  }
  assert.equal(released, allocated)
})

const localWind = {
  id: 'yard-gust',
  seed: 41,
  min: [-20, -1, -20] as const,
  max: [20, 10, 20] as const,
  wavelength: 11,
  periodSeconds: 3,
  bendPerSpeed: 0.08
}

function mountWeather() {
  const scene = new THREE.Scene()
  const api = install({ THREE }).bind(undefined, { instancePath: 'yard', readScene: () => scene })
  return { scene, api }
}

test('bounded wind shifts the landing of actual rain against mounted roof and ground', () => {
  const { scene, api } = mountWeather()
  const horizontal = (width: number, depth: number, y: number) => {
    const shape = new THREE.Mesh(new THREE.PlaneGeometry(width, depth), new THREE.MeshBasicMaterial())
    shape.rotation.x = -Math.PI / 2
    shape.position.y = y
    scene.add(shape)
    return shape
  }
  const ground = horizontal(50, 50, 0)
  const roof = horizontal(1, 1, 2)
  const input = {
    seed: 29,
    origin: [0, 3, 0] as [number, number, number],
    size: [0.01, 0.01] as const,
    yaw: 0,
    fallSpeed: 2,
    startSeconds: 0,
    stopSeconds: 1,
    ratePerSecond: 2,
    lifeSeconds: 3
  }
  const still = api.precipitation(input, ground, [roof])
  const east = api.precipitation(input, ground, [roof], { wind: { ...localWind, velocity: [12, 0, 0] } })
  const west = api.precipitation(input, ground, [roof], { wind: { ...localWind, velocity: [-12, 0, 0] } })
  const out = api.precipitation(input, ground, [roof], {
    wind: { ...localWind, min: [9, 2, 9], velocity: [12, 0, 0] }
  })
  const read = (source: typeof still) => source.sampleAt(0.2)[0]?.landing
  assert.equal(read(still)?.surfaceId, 'yard/roof/0')
  assert.deepEqual(read(out), read(still))
  assert.equal(read(east)?.surfaceId, 'yard/yard-top')
  assert.equal(read(west)?.surfaceId, 'yard/yard-top')
  assert.ok(read(east)!.point[0] > 1)
  assert.ok(read(west)!.point[0] < -1)
  const first = east.sampleAt(0.25)
  east.sampleAt(2)
  assert.deepEqual(east.sampleAt(0.25), first)
})

test('the mounted nozzle changes actual emission and landing without adopting a foreign or mutated anchor', () => {
  const { scene, api } = mountWeather()
  const ground = new THREE.Mesh(new THREE.PlaneGeometry(50, 50), new THREE.MeshBasicMaterial())
  ground.rotation.x = -Math.PI / 2
  const parent = new THREE.Group()
  parent.position.set(1, 2, 0)
  const right = new THREE.Group()
  const left = new THREE.Group()
  right.rotation.z = Math.PI / 4
  left.rotation.z = -Math.PI / 4
  parent.add(right, left)
  scene.add(ground, parent)
  const nozzle = (anchor: typeof left) => ({ anchor, direction: [0, -1, 0] as const })
  const life = { seed: 0, startSeconds: 0, stopSeconds: 1, ratePerSecond: 1, lifeSeconds: 3 }
  const rain = {
    ...life,
    origin: [100, 100, 100] as [number, number, number],
    size: [0.01, 0.01] as const,
    yaw: 0,
    fallSpeed: 4
  }
  const a = api.precipitation(rain, ground, [], { nozzle: nozzle(right) })
  const b = api.precipitation(rain, ground, [], { nozzle: nozzle(left) })
  const east = a.sampleAt(0.1)[0]!
  const west = b.sampleAt(0.1)[0]!
  assert.ok(Math.abs(east.landing!.point[0] - 3) < 0.01)
  assert.ok(Math.abs(west.landing!.point[0] + 1) < 0.01)
  assert.equal(a.sampleAt(1).length, 0)
  const source = api.environment.flow(
    { ...life, id: 'jet', initialSpeed: [4, 4], acceleration: [0, 0, 0] },
    nozzle(left)
  )
  assert.deepEqual(source.sampleAt(0)[0]?.position, [1, 2, 0])
  assert.ok(source.sampleAt(0.5)[0]!.velocity[0] < 0)
  assert.throws(() => api.precipitation(rain, ground, [], { nozzle: nozzle(new THREE.Group()) }), /E_WEATHER_SCOPE/)
  assert.throws(
    () => api.precipitation(rain, ground, [], { nozzle: { anchor: right, direction: [0, 1, 0] } }),
    /must point below/
  )
  parent.position.x++
  assert.throws(() => a.sampleAt(0.1), /nozzle changed/)
  assert.throws(() => source.sampleAt(0.1), /nozzle changed/)
})

test('crown sampling binds the actual descendant to its root and reverses bend without moving that root', () => {
  const { scene, api } = mountWeather()
  const root = new THREE.Group()
  const crown = new THREE.Group()
  root.position.set(5, 0, 2)
  crown.position.y = 3
  root.add(crown)
  scene.add(root)
  const east = api.environment.canopy({ root, crown, wind: { ...localWind, velocity: [8, 0, 0] } })
  const west = api.environment.canopy({ root, crown, wind: { ...localWind, velocity: [-8, 0, 0] } })
  const first = east.sampleAt(0.7)
  const second = west.sampleAt(0.7)
  assert.deepEqual(first.root, [5, 0, 2])
  assert.deepEqual(first.crown, [5, 3, 2])
  assert.deepEqual(second.root, first.root)
  assert.ok(first.bend.angle > 0)
  assert.equal(second.bend.angle, first.bend.angle)
  assert.equal(first.bend.direction[0], 1)
  assert.equal(second.bend.direction[0], -1)
  assert.deepEqual(root.position.toArray(), [5, 0, 2])
  scene.add(crown)
  assert.throws(() => east.sampleAt(0.7), /not a descendant/)
})
