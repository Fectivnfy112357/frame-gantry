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
