import assert from 'node:assert/strict'
import test from 'node:test'
import * as T from 'three'
import { buildCoverageSurface } from '../../../packages/engine/scene3d/src/materials/coverage-surface.ts'
import { coverageMasksOf, createMaskRegistry } from '../../../packages/engine/scene3d/src/materials/masks.ts'

const bound = {
  owner: { instancePath: 'assembly/wet', objectId: 'deck', resultName: 'rain' },
  surfaceId: 'deck-a',
  space: 'world-xz',
  rect: { origin: [4, 0, 0], size: [4, 4] },
  resolution: [4, 4],
  validWindow: { fromSeconds: 1, toSeconds: 3 }
} as const

test('actual material uses wet coverage only over its translated finite region and within the declared source window', () => {
  const scene = new T.Scene()
  const build = (instancePath: string, rain: boolean) => {
    const surface = buildCoverageSurface(
      T,
      {
        descriptor: {
          ...bound,
          owner: { ...bound.owner, instancePath },
          rect: { origin: [...bound.rect.origin], size: [...bound.rect.size] },
          resolution: [...bound.resolution]
        },
        rainRect: rain ? { min: [4, 0], max: [6, 4] } : null,
        shelterRects: [],
        subsamples: 1,
        byteLimit: 64,
        maxSampleTests: 32
      },
      { dry: '#333333', wet: '#445566', roughness: { dry: 0.75, wet: 0.25 } },
      { instancePath, scene }
    )
    scene.add(surface.mesh)
    return surface
  }
  const wet = build('assembly/wet', true)
  const dry = build('assembly/dry', false)
  assert.equal(wet.sample([4.5, 0, 0.5], 1), 1)
  assert.equal(wet.sample([6.5, 0, 0.5], 1), 0)
  assert.equal(wet.sample([0.5, 0, 0.5], 1), 0)
  assert.equal(wet.sample([4.5, 0, 0.5], 0.99), null)
  assert.equal(wet.sample([4.5, 0, 0.5], 3), null)
  assert.equal(dry.sample([4.5, 0, 0.5], 1), 0)
  wet.at(1)
  dry.at(1)
  const at = (surface: typeof wet, x: number) => {
    const i = (3 * 4 + x) * 4
    return {
      color: Array.from(surface.mesh.material.map.image.data.slice(i, i + 4)),
      roughness: surface.mesh.material.roughnessMap.image.data[i + 1]
    }
  }
  assert.deepEqual(at(wet, 2), at(dry, 2), 'outside the mask leaves the actual material texel bitwise dry')
  assert.deepEqual(at(dry, 0), at(dry, 2))
  assert.notDeepEqual(at(wet, 0).color, at(dry, 0).color)
  assert.equal(at(wet, 0).roughness, 0.25)
  assert.equal(at(dry, 0).roughness, 0.75)
  const wetMaterial = wet.mesh.material
  const wetMaps = { map: wetMaterial.map, roughnessMap: wetMaterial.roughnessMap }
  const drawWet = () => wetMaterial.onBeforeRender({}, scene, null, wet.mesh.geometry, wet.mesh)
  const dryMaterial = dry.mesh.material
  wetMaterial.roughnessMap = dryMaterial.roughnessMap
  assert.throws(drawWet, /E_COVERAGE_SCOPE.*maps were replaced/)
  wetMaterial.roughnessMap = wetMaps.roughnessMap
  wet.at(3)
  wetMaterial.map = wetMaps.map
  assert.throws(
    drawWet,
    /E_COVERAGE_SCOPE.*maps were replaced/,
    'even the same mount cannot borrow its wet map in a dry window'
  )
  wet.at(3)
  assert.doesNotThrow(drawWet)
  wet.mesh.geometry.dispose()
  assert.throws(
    () => coverageMasksOf(scene, 'assembly/wet').coverageAt('deck', 'deck-a', 'rain', [4.5, 0, 0.5], 1, 'environment'),
    /E_MASK_MISSING.*assembly\/wet.*deck/
  )
  assert.equal(dry.sample([4.5, 0, 0.5], 1), 0, 'releasing the wet owner does not revoke its dry namesake')
})

test('mask names are instance and surface scoped; invalid, duplicate and absent producers do not turn into coverage', () => {
  const wet = createMaskRegistry('assembly/wet')
  const dry = createMaskRegistry('assembly/dry')
  const ref = {
    owner: { ...bound.owner },
    surfaceId: 'deck-a',
    key: 'rain',
    frame: { space: 'world-xz', origin: [4, 0, 0], axis: 'y-up', units: 'm', transformOwner: 'surface' },
    validWindow: { fromSeconds: 1, toSeconds: 3 }
  } satisfies Parameters<typeof wet.registerStatic>[0]
  wet.registerStatic(ref, ([x]) => (x < 5 ? 1 : 0))
  ref.validWindow.toSeconds = 100
  assert.equal(wet.apply('deck', 'deck-a', 'rain', [4, 0, 0], 1, 0.7, 0.3), 0.3)
  assert.equal(wet.apply('deck', 'deck-a', 'rain', [5, 0, 0], 1, 0.7, 0.3), 0.7)
  assert.equal(wet.apply('deck', 'deck-a', 'rain', [4, 0, 0], 3, 0.7, 0.3), null)
  assert.throws(
    () => wet.coverageAt('deck', 'deck-a', 'rain', [4, 0, 0], 1, 'environment'),
    /E_MASK_MISSING.*environment/
  )
  assert.throws(() => dry.registerStatic(ref, () => 0), /E_MASK_SCOPE.*assembly\/wet.*assembly\/dry/)
  assert.throws(() => dry.apply('deck', 'deck-a', 'rain', [4, 0, 0], 1, 0.7, 0.3), /E_MASK_MISSING.*assembly\/dry/)
  assert.throws(() => wet.apply('deck', 'deck-b', 'rain', [4, 0, 0], 1, 0.7, 0.3), /E_MASK_MISSING.*deck-b/)
  assert.throws(() => wet.registerStatic(ref, () => 0), /E_MASK_DUPLICATE/)
  assert.throws(() => wet.registerStatic({ ...ref, frame: undefined as never }, () => 0), /E_MASK_FRAME/)
  assert.throws(
    () => wet.registerStatic({ ...ref, frame: { ...ref.frame, transformOwner: 'other' as never } }, () => 0),
    /E_MASK_FRAME/
  )
})

test('shared material reader cannot sample a detached, moved or released adopted wet surface', () => {
  const scene = new T.Scene()
  const instancePath = bound.owner.instancePath
  const surface = buildCoverageSurface(
    T,
    {
      descriptor: {
        ...bound,
        rect: { origin: [...bound.rect.origin], size: [...bound.rect.size] },
        resolution: [...bound.resolution]
      },
      rainRect: { min: [4, 0], max: [6, 4] },
      shelterRects: [],
      subsamples: 1,
      byteLimit: 64,
      maxSampleTests: 32
    },
    { dry: '#333333', wet: '#445566', roughness: { dry: 1, wet: 0.25 } },
    { instancePath, scene }
  )
  const read = (x: number) =>
    coverageMasksOf(scene, instancePath).coverageAt('deck', 'deck-a', 'rain', [x, 0, 0.5], 1, 'environment')
  assert.throws(() => read(4.5), /E_COVERAGE_SCOPE.*adopted/)
  scene.add(surface.mesh)
  assert.equal(read(4.5), 1)
  assert.equal(read(6.5), 0)
  surface.mesh.position.y += 1
  assert.throws(() => read(4.5), /E_COVERAGE_TRANSFORM/)
  surface.mesh.position.y -= 1
  assert.equal(read(4.5), 1)
  surface.mesh.removeFromParent()
  assert.throws(() => read(4.5), /E_COVERAGE_SCOPE.*adopted/)
  surface.mesh.material.dispose()
  surface.mesh.geometry.dispose()
  assert.throws(() => read(4.5), /E_MASK_MISSING.*rain/)
})

test('adopted surface uploads its static base under wetness without changing other surface pixels', () => {
  const scene = new T.Scene()
  const make = (instancePath: string, environment = 'rain', frameOrigin: [number, number, number] = [4, 0, 0]) =>
    buildCoverageSurface(
      T,
      {
        descriptor: {
          ...bound,
          owner: { ...bound.owner, instancePath },
          rect: { origin: [...bound.rect.origin], size: [...bound.rect.size] },
          resolution: [...bound.resolution]
        },
        rainRect: { min: [4, 0], max: [5, 4] },
        shelterRects: [],
        subsamples: 1,
        byteLimit: 64,
        maxSampleTests: 32,
        ...(instancePath === 'dry'
          ? {}
          : {
              staticMask: {
                frame: { space: 'world-xz', origin: frameOrigin, axis: 'y-up', units: 'm', transformOwner: 'surface' },
                rect: { min: [4, 0], max: [6, 4] },
                validWindow: { fromSeconds: 0, toSeconds: 2 },
                color: '#ff0000',
                amount: 1,
                environment
              }
            })
      },
      { dry: '#333333', wet: '#445566', roughness: { dry: 0.75, wet: 0.25 } },
      { instancePath, scene }
    )
  assert.throws(() => make('bad-env', 'absent'), /E_MASK_MISSING.*bad-env.*expected environment absent/)
  assert.throws(() => make('wrong-frame', 'rain', [5, 0, 0]), /E_MASK_FRAME.*wrong-frame/)
  const layered = make('layered')
  const dry = make('dry')
  scene.add(layered.mesh, dry.mesh)
  const texel = (surface: typeof layered, x: number) => {
    const { map } = surface.mesh.material
    return Array.from(map.image.data.slice(x * 4, x * 4 + 4))
  }
  layered.at(0)
  assert.deepEqual(texel(layered, 0), [1, 0, 0, 1])
  assert.equal(layered.sampleStatic([4.5, 0, 0.5], 0), 1)
  assert.equal(layered.sampleStatic([6.5, 0, 0.5], 0), 0)
  assert.equal(layered.sampleStatic([4.5, 0, 0.5], 2), null)
  layered.at(1)
  dry.at(1)
  assert.deepEqual(texel(layered, 0), texel(dry, 0), 'the fully wet texel overrides the static color')
  assert.deepEqual(texel(layered, 1), [1, 0, 0, 1], 'outside rain but within static mask')
  assert.deepEqual(texel(layered, 2), texel(dry, 2), 'outside both sources remains bitwise dry')
  assert.notDeepEqual(texel(layered, 1), texel(dry, 1), 'same surface name does not share a layer')
  layered.at(2)
  assert.deepEqual(texel(layered, 1), texel(dry, 1), 'half-open static window expires')
  layered.at(0)
  assert.deepEqual(texel(layered, 0), [1, 0, 0, 1], 'cold and reverse seek agree')
  layered.mesh.geometry.dispose()
  assert.throws(() => layered.sampleStatic([4.5, 0, 0.5], 0), /E_MASK_MISSING/)
})

test('only the real environment can register dynamic wetness in the materials registry', () => {
  const instancePath = bound.owner.instancePath
  const registry = coverageMasksOf(new T.Scene(), instancePath)
  const descriptor = {
    ...bound,
    rect: {
      origin: [...bound.rect.origin] as [number, number, number],
      size: [...bound.rect.size] as [number, number]
    },
    resolution: [...bound.resolution] as [number, number]
  }
  const impostor = {
    descriptor,
    animated: true,
    coverageAt: () => 1,
    copyTexels: () => new Float32Array(16).fill(1),
    shelterPosesAt: () => []
  }
  assert.throws(() => registry.registerEnvironment('rain', impostor), /E_MASK_SOURCE.*assembly\/wet.*deck-a\/rain/)
  assert.throws(() => registry.coverageAt('deck', 'deck-a', 'rain', [4.5, 0, 0.5], 1, 'environment'), /E_MASK_MISSING/)
})

test('reparenting preserves wet leases; resource teardown retires them before a same-name rebuild', () => {
  const scene = new T.Scene()
  const instancePath = bound.owner.instancePath
  const mutableRoughness = { dry: 0.75, wet: 0.25 }
  const allocate = (path: string, start: number, rainy: boolean, staticAmount: number) =>
    buildCoverageSurface(
      T,
      {
        descriptor: {
          ...bound,
          owner: { ...bound.owner, instancePath: path },
          rect: { origin: [...bound.rect.origin], size: [...bound.rect.size] },
          resolution: [...bound.resolution],
          validWindow: { fromSeconds: start, toSeconds: start + 2 }
        },
        rainRect: rainy ? { min: [4, 0], max: [8, 4] } : null,
        shelterRects: [{ min: [4, 0], max: [5, 4] }],
        shelterVelocities: [[1, 0]],
        subsamples: 1,
        byteLimit: 64,
        maxSampleTests: 64,
        staticMask: {
          frame: { space: 'world-xz', origin: [4, 0, 0], axis: 'y-up', units: 'm', transformOwner: 'surface' },
          rect: { min: [4, 0], max: [5, 4] },
          validWindow: { fromSeconds: start, toSeconds: start + 1 },
          amount: staticAmount,
          color: '#ff0000',
          environment: 'rain'
        }
      },
      { dry: '#333333', wet: '#445566', roughness: mutableRoughness },
      { instancePath: path, scene }
    )
  const wet = allocate(instancePath, 13, true, 1)
  mutableRoughness.dry = 0.9
  mutableRoughness.wet = 0.6
  const dry = allocate('assembly/dry', 13, false, 1)
  const ancestor = new T.Group()
  // Attach the mesh under its intended parent before the parent adopts the scene.
  ancestor.add(wet.mesh)
  scene.add(ancestor, dry.mesh)
  const read = (x: number, seconds: number) =>
    coverageMasksOf(scene, instancePath).coverageAt('deck', 'deck-a', 'rain', [x, 0, 0.5], seconds, 'environment')
  assert.equal(read(4.5, 12.99), null)
  assert.equal(read(4.5, 13), 0)
  assert.equal(read(5.5, 13), 1)
  assert.equal(read(4.5, 14), 1)
  assert.equal(read(5.5, 14), 0)
  assert.equal(read(4.5, 15), null)
  assert.equal(dry.sample([4.5, 0, 0.5], 14), 0)
  wet.at(14.25)
  const old = wet.mesh.material.roughnessMap
  const warm = old.image.data.slice()
  assert.equal(warm[49], 0.25, 'advancing a moving mask uses the adopted wet endpoint, not a mutated input')
  assert.equal(warm[53], 0.75, 'advancing a moving mask uses the adopted dry endpoint')
  Object.assign(mutableRoughness, { dry: 0.75, wet: 0.25 })
  let disposed = 0
  old.addEventListener('dispose', () => disposed++)
  const regrouped = new T.Group()
  scene.add(regrouped)
  regrouped.add(ancestor)
  assert.equal(disposed, 0)
  assert.equal(read(4.5, 14), 1)
  regrouped.remove(ancestor)
  assert.throws(() => read(4.5, 14), /E_COVERAGE_SCOPE.*not bound/)
  wet.mesh.material.dispose()
  assert.equal(disposed, 1)
  assert.throws(() => read(4.5, 14), /E_MASK_MISSING/)
  assert.throws(() => wet.at(14.25), /E_COVERAGE_SCOPE.*released/)
  // A fresh lifecycle with the same key but a different absolute source
  // window must reproduce the material at the same local instant, not reuse it.
  const next = allocate(instancePath, 43, true, 0.25)
  scene.add(next.mesh)
  next.at(44.25)
  assert.notEqual(next.mesh.material.roughnessMap, old)
  assert.deepEqual(next.mesh.material.roughnessMap.image.data, warm)
  assert.equal(read(4.5, 14.25), null)
  assert.equal(read(4.5, 44.25), 1)
  assert.equal(next.sampleStatic([4.5, 0, 0.5], 43), 0.25)
  assert.throws(() => wet.sampleStatic([4.5, 0, 0.5], 43), /E_MASK_MISSING.*released/)
  wet.mesh.material.dispose()
  wet.mesh.geometry.dispose()
  assert.equal(disposed, 1)
  assert.equal(read(4.5, 44.25), 1)
})
