import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import * as THREE from 'three'
import { install } from '../../../packages/engine/scene3d/src/vendor-entry.ts'

test('same-named rain yard surfaces consume only their own coverage and seek with the authored roof', async () => {
  const component = new URL('../../../components/shots/rain-shelter/src/index.ts', import.meta.url)
  const { default: rainShelter } = await import(component.href)
  const theme = { 'color.muted': '#475569', 'color.surface': '#1e293b', 'color.accent': '#60a5fa' }
  const vendor = install({ THREE })
  const createYard = async (instancePath: string, input: object, author = instancePath) => {
    const scene = new THREE.Scene()
    const camera = new THREE.OrthographicCamera(-5, 5, 4, -4)
    const el: { __wetCoverage?: any } = {}
    const clock = { instanceStartFrame: 24, validFrames: 24, fps: 24 }
    const bytes = readFileSync(new URL('../../../components/shots/rain-shelter/assets/layout.json', import.meta.url))
    await rainShelter.mount(el, {
      three: THREE,
      scene,
      camera,
      clock,
      scene3d: vendor.bind(theme, { instancePath, readScene: () => scene }),
      instancePath: author,
      asset: () => 'data:application/json;base64,' + bytes.toString('base64'),
      slots: { label: JSON.stringify(input) },
      material: () => new THREE.MeshBasicMaterial({ color: theme['color.accent'] })
    })
    const { field, roofs } = el.__wetCoverage
    const material = field.mesh.material
    const draw = (projectSeconds: number) => rainShelter.drawAt({ el, clock: { projectSeconds } })
    const point: [number, number, number] = [-2.125, 0, -0.625]
    const wetAt = (s: number) => field.sample(point, s)
    const texel = () => {
      const crop = material.uniforms.cropGrid!.value
      const data = material.uniforms.coverage!.value.image.data
      return data[(13 - crop.y) * crop.z + (11 - crop.x)]
    }
    return { scene, field, roofs, draw, wetAt, texel, material }
  }
  await assert.rejects(createYard('selected-yard', {}, 'spoofed-yard'), /E_COVERAGE_SCOPE.*spoofed-yard.*selected-yard/)
  const moving = await createYard('moving-yard', { shelterVelocities: [[8, 0]] })
  const uncovered = await createYard('open-yard', { shelterRects: [] })
  const first = 1.25
  const later = 1.5
  const out = 1.75
  moving.draw(first)
  uncovered.draw(first)
  assert.equal(moving.wetAt(first), 0)
  assert.equal(moving.texel(), 0)
  assert.equal(uncovered.wetAt(first), 1)
  assert.equal(uncovered.texel(), 1)
  assert.equal(moving.roofs[0].roof.position.x, -2)
  // The exposed receiver is a dry-land plane, not a water body or wave source.
  assert.deepEqual(uncovered.scene.children, [uncovered.field.mesh])
  moving.draw(later)
  assert.equal(moving.roofs[0].roof.position.x, 0)
  assert.equal(moving.wetAt(later), 1)
  assert.equal(moving.texel(), 1)
  moving.draw(out)
  assert.equal(moving.wetAt(out), null)
  assert.equal(moving.material.uniforms.present!.value, 0)
  moving.draw(first)
  assert.equal(moving.roofs[0].roof.position.x, -2)
  assert.equal(moving.texel(), 0)
  assert.equal(uncovered.texel(), 1)
  // The same named surface can be regrouped while keeping this scene and its
  // original placement. The foreign draw and foreign adoption cannot consume it.
  const group = new THREE.Group()
  moving.scene.add(group)
  group.add(moving.field.mesh)
  moving.draw(first)
  assert.equal(moving.wetAt(first), 0)
  const drawMaterial = (scene: unknown, mesh = moving.field.mesh) =>
    moving.material.onBeforeRender(null, scene, null, mesh.geometry, mesh)
  assert.throws(() => drawMaterial(uncovered.scene), /E_COVERAGE_SCOPE.*moving-yard.*foreign draw/)
  const borrowed = new THREE.Mesh(moving.field.mesh.geometry, moving.material)
  uncovered.scene.add(borrowed)
  assert.throws(() => drawMaterial(uncovered.scene, borrowed), /E_COVERAGE_SCOPE.*moving-yard.*foreign draw/)
  uncovered.scene.add(moving.field.mesh)
  assert.throws(() => moving.draw(first), /E_COVERAGE_SCOPE.*moving-yard.*not bound/)
  assert.throws(() => moving.wetAt(first), /E_COVERAGE_SCOPE.*moving-yard.*not bound/)
  group.add(moving.field.mesh)
  drawMaterial(moving.scene)
  moving.material.dispose()
  assert.throws(() => moving.draw(first), /E_COVERAGE_SCOPE.*released/)
  assert.throws(() => drawMaterial(moving.scene), /E_COVERAGE_SCOPE.*released/)
  assert.equal(uncovered.wetAt(first), 1)
  uncovered.material.dispose()
})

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
