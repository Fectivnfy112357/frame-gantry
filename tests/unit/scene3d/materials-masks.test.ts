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
